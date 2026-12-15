/* eslint-disable no-console */
/**
 * Automated web test of the prototype with Chrome's VIRTUAL authenticator (DevTools protocol, WebAuthn domain,
 * `hasPrf: true`): no real passkey, no network. Tools are temporary, outside the project's package.json:
 *   npm install --prefix <dir> esbuild playwright-core
 *   PRF_TOOLS=<dir> CHROME=<path to chrome> node prototypes/passkey-prf/web/e2e.mjs
 * (CHROME defaults to Playwright's cached Chromium.) Exit code 1 if any check fails.
 */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tools = process.env.PRF_TOOLS;
if (!tools) throw new Error('PRF_TOOLS must point to a folder with esbuild and playwright-core');
const { chromium } = createRequire(path.join(tools, 'package.json'))('playwright-core');

function defaultChrome() {
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  const dir = readdirSync(cache)
    .filter(name => /^chromium-\d+$/.test(name))
    .sort()
    .pop();
  if (!dir) throw new Error('Set CHROME to a Chrome or Chromium executable');
  return path.join(cache, dir, 'chrome-linux64', 'chrome');
}

execFileSync(process.execPath, [path.join(here, 'build.mjs')], {
  stdio: 'inherit',
  env: process.env,
});
const server = await startServer(0);
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? defaultChrome(),
  headless: true,
});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};

/** A tab with its own virtual authenticator, like a device with its own passkey provider. */
async function device(options) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      ...options,
    },
  });
  await page.goto(url);
  await page.waitForFunction(() => window.prfProto !== undefined);
  const call = (fn, arg) =>
    page
      .evaluate(([name, value]) => window.prfProto[name](value), [fn, arg])
      .catch(error => ({
        thrown: String(error.message ?? error).split('\n')[0],
      }));
  return { context, page, cdp, authenticatorId, call };
}

try {
  // --- Device A: authenticator with PRF ---
  const a = await device({ hasPrf: true });
  const support = await a.call('support');
  console.log('Support reported by the page:', JSON.stringify(support));
  check(
    'page sees WebAuthn and a platform authenticator',
    support.webauthn && support.platformAuthenticator,
  );

  const created = await a.call('create');
  console.log(
    'Creation:',
    JSON.stringify({ ...created, seal: created.seal && `${created.seal.slice(0, 16)}…` }),
  );
  check('creation reports prf.enabled = true', created.prfEnabled === true);

  // If the authenticator gives no PRF at creation, a first authentication seals (the production path).
  let seal = created.seal;
  let sealedRk = created.recoveryKey;
  let firstPrf = created.prfAtCreation;
  if (!seal) {
    const first = await a.call('authenticate', { credentialId: created.credentialId });
    seal = first.seal;
    sealedRk = first.recoveryKey;
    firstPrf = first.prf;
  }
  check(
    'a fictitious RK is sealed with the PRF secret',
    typeof seal === 'string' && seal.length > 0,
  );

  // Session 2: page reloaded (no state in memory), the seal comes back "from the server".
  await a.page.reload();
  await a.page.waitForFunction(() => window.prfProto !== undefined);
  const reopened = await a.call('authenticate', { seal });
  check(
    'session 2: same PRF secret as at creation',
    reopened.prf === firstPrf,
    `${reopened.prf} / ${firstPrf}`,
  );
  check('session 2: RK reopened, identical', reopened.recoveryKey === sealedRk && !reopened.error);

  // Session 3: a third evaluation, to show stability.
  const again = await a.call('authenticate', { seal });
  check(
    'session 3: same PRF secret again',
    again.prf === firstPrf && again.recoveryKey === sealedRk,
  );

  // Another passkey on the same device: another secret, and it cannot open the seal.
  const other = await a.call('create');
  const otherAuth = await a.call('authenticate', { seal, credentialId: other.credentialId });
  check(
    'another passkey gives another PRF secret',
    otherAuth.prf !== null && otherAuth.prf !== firstPrf,
  );
  check(
    'another passkey cannot open the seal',
    otherAuth.error === 'SyncCryptoError',
    otherAuth.error,
  );

  // Same passkey, another account: the PRF input differs, so the secret differs.
  const otherAccount = await a.call('authenticate', {
    credentialId: created.credentialId,
    accountHex: '00112233445566778899aabbccddeeff',
  });
  check('same passkey, another account: another secret', otherAccount.prf !== firstPrf);

  // --- Device B: the passkey "synchronized" by copying it into another virtual authenticator ---
  const { credentials } = await a.cdp.send('WebAuthn.getCredentials', {
    authenticatorId: a.authenticatorId,
  });
  const exported = credentials.find(
    c => Buffer.from(c.credentialId, 'base64').toString('base64url') === created.credentialId,
  );
  const b = await device({ hasPrf: true });
  let imported = true;
  try {
    await b.cdp.send('WebAuthn.addCredential', {
      authenticatorId: b.authenticatorId,
      credential: exported,
    });
  } catch (error) {
    imported = false;
    console.log('addCredential refused:', String(error.message ?? error));
  }
  if (imported) {
    const onB = await b.call('authenticate', { seal });
    console.log('Device B (copied passkey):', JSON.stringify(onB));
    const verdict =
      onB.prf === firstPrf
        ? 'computes the same PRF secret from the copied passkey'
        : onB.prf === null
          ? 'gets NO PRF secret from the copied passkey'
          : 'computes ANOTHER PRF secret from the copied passkey';
    console.log(
      `INFO device B ${verdict}: the DevTools protocol does not export the PRF seed (CredRandom), so a ` +
        'copied virtual passkey is not a synced one. Synchronization can only be tested on real devices.',
    );
  }

  // --- Device C: authenticator WITHOUT PRF (e.g. a provider without hmac-secret) ---
  const c = await device({ hasPrf: false });
  const createdC = await c.call('create');
  console.log('Creation without PRF:', JSON.stringify(createdC));
  check(
    'without PRF: no PRF result and no seal at creation',
    createdC.prfAtCreation === null && createdC.seal === null,
  );
  const authC = await c.call('authenticate', { credentialId: createdC.credentialId });
  check(
    'without PRF: authentication gives no secret (fallback needed)',
    authC.error === 'NO_PRF',
    authC.error,
  );

  // --- Device D: authenticator that cannot verify the user: creation must fail (UV required) ---
  const d = await device({ hasPrf: true, hasUserVerification: false, isUserVerified: false });
  const createdD = await d.call('create');
  check(
    'without user verification: creation refused',
    typeof createdD.thrown === 'string',
    createdD.thrown,
  );
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
