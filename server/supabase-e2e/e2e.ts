/**
 * End-to-end check of Moni accounts against the LOCAL Supabase stack (`npx supabase start`, then
 * `npx supabase functions serve sync`): `npm run supabase:e2e`. Fictitious data only.
 *
 * Scenario: a user created with the authSecret derived from the password (never the password itself)
 * signs in without second factor (optional); a device creates the sync account with the recovery key
 * sealed by the password; a second device joins with the password alone; a third one through a device
 * request (same 6-digit code on both sides); another user sees nothing; the third device is revoked (key
 * rotation, its sessions fall); the recovery code is renewed; 2FA turned on: aal1 refused, then a 2FA
 * recovery code removes the factor; the database holds nothing readable; deleting the user deletes
 * everything. Since 15/12/2026: the approved device learns the recovery key from the block shared with
 * the devices, a revocation replaces it (password required, the old code refused), and a Google session
 * (amr "oauth", token signed with the local stack's JWT secret) is not asked for the TOTP.
 */
import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApiResponse } from '@/features/sync/domain/api';
import { derivePasswordKeys } from '@/features/sync/domain/crypto/passwordKeys';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import { fictitiousBudget, fictitiousTx, FICTITIOUS_MARKER } from '../sync-dev/fictitiousBudget';

const TODAY = '2026-12-14';
const SERVER_ID = 'moni-sync';

function localStatus(): Record<string, string> {
  const out = execFileSync('npx', ['-y', 'supabase@3.6.0', 'status', '-o', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return JSON.parse(out.slice(out.indexOf('{')));
}

function base32(text: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], b => parseInt(b, 2));
}

/** RFC 6238 code (30 s, 6 digits, SHA-1), what an authenticator app shows. */
function totp(secret: string, at = Date.now()): string {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(Math.floor(at / 30_000)));
  const mac = hmac(sha1, base32(secret), counter);
  const offset = mac[mac.length - 1] & 0xf;
  const value = new DataView(mac.buffer, mac.byteOffset + offset, 4).getUint32(0) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

function check(condition: unknown, what: string): asserts condition {
  if (!condition) throw new Error(`FAILED: ${what}`);
  console.log(`ok - ${what}`);
}

function transport(env: Record<string, string>, user: SupabaseClient): SyncTransport {
  return async request => {
    const { data } = await user.auth.getSession();
    const headers: Record<string, string> = {
      apikey: env.PUBLISHABLE_KEY ?? env.ANON_KEY,
      authorization: `Bearer ${data.session?.access_token ?? ''}`,
    };
    if (request.token) headers['x-moni-device-token'] = request.token;
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${env.FUNCTIONS_URL}/sync${request.path}`, {
      method: request.method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = { error: 'bad-request', detail: text.slice(0, 200) };
    }
    return { status: response.status, body } satisfies ApiResponse;
  };
}

const device = (env: Record<string, string>, user: SupabaseClient) =>
  createSyncClient({
    transport: transport(env, user),
    store: memorySyncStore(),
    serverId: SERVER_ID,
    random: length => webcrypto.getRandomValues(new Uint8Array(length)),
    now: Date.now,
    acknowledge: DRAFT_PROTOCOL_ACK,
  });

async function signedInUser(env: Record<string, string>, email: string, password: string) {
  const user = createClient(env.API_URL, env.PUBLISHABLE_KEY ?? env.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await user.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return user;
}

const psql = (query: string) =>
  execFileSync(
    'docker',
    ['exec', 'supabase_db_moni', 'psql', '-U', 'postgres', '-At', '-c', query],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

/**
 * The same session's access token with another `amr` claim, signed HS256 with the LOCAL stack's JWT secret
 * (accepted by its Auth server, GOTRUE_JWT_VALID_METHODS): stands for a Google sign-in, which the local
 * stack cannot do. The session itself is real (the function checks the token with the Auth server).
 */
function withAmr(token: string, secret: string, methods: string[]): string {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  claims.amr = methods.map(method => ({ method, timestamp: claims.iat }));
  const text = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));
  const body = `${text({ alg: 'HS256', typ: 'JWT' })}.${text(claims)}`;
  const mac = hmac(sha256, new TextEncoder().encode(secret), new TextEncoder().encode(body));
  return `${body}.${b64url(mac)}`;
}

async function callWithToken(env: Record<string, string>, token: string, path: string) {
  const response = await fetch(`${env.FUNCTIONS_URL}/sync${path}`, {
    headers: { apikey: env.PUBLISHABLE_KEY ?? env.ANON_KEY, authorization: `Bearer ${token}` },
  });
  await response.text();
  return response.status;
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const env = localStatus();
  const admin = createClient(env.API_URL, env.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-${Date.now()}@moni.test`;
  const password = 'Fictif-2026-e2e';
  // What the app sends instead of the password (real scrypt cost).
  const keys = await derivePasswordKeys(email, password);
  const created = await admin.auth.admin.createUser({
    email,
    password: keys.authSecret,
    email_confirm: true,
  });
  if (created.error) throw created.error;
  const userId = created.data.user.id;
  const raw = await createClient(env.API_URL, env.PUBLISHABLE_KEY ?? env.ANON_KEY, {
    auth: { persistSession: false },
  }).auth.signInWithPassword({ email, password });
  check(raw.error?.code === 'invalid_credentials', 'Supabase never knew the password itself');

  // Password only, no second factor: aal1 is enough (2FA is optional).
  const alice = await signedInUser(env, email, keys.authSecret);
  const firstTry = await transport(env, alice)({ method: 'GET', path: '/v0/accounts/mine' });
  check(firstTry.status === 200, 'a session without second factor is accepted (2FA optional)');

  // First device creates the account, the recovery key sealed by the password, and uploads a change.
  const phone = device(env, alice);
  const budget = fictitiousBudget(TODAY);
  const { recoveryCode } = await phone.createAccount(budget, { sealWith: keys.wrapKey });
  const changed = { ...budget, txs: [...budget.txs, fictitiousTx('e2e-1', 'Pain', 250, TODAY)] };
  const uploaded = await phone.sync(changed, TODAY);
  check(uploaded.uploaded && uploaded.version === 2, 'the first device uploads version 2');

  // Another user sees nothing.
  const bobEmail = `e2e-bob-${Date.now()}@moni.test`;
  const bobCreated = await admin.auth.admin.createUser({
    email: bobEmail,
    password: keys.authSecret,
    email_confirm: true,
  });
  if (bobCreated.error) throw bobCreated.error;
  const bob = await signedInUser(env, bobEmail, keys.authSecret);
  const bobView = await transport(env, bob)({ method: 'GET', path: '/v0/accounts/mine' });
  check(
    bobView.status === 200 && (bobView.body as { accountId: unknown }).accountId === null,
    'another user does not see the account',
  );
  check((await device(env, bob).joinWithPassword(keys.wrapKey)) === 'no-account', 'nor its seal');

  // New phone: signs in with the password, joins on its own.
  const again = await signedInUser(env, email, keys.authSecret);
  const newPhone = device(env, again);
  check((await newPhone.joinWithPassword(keys.wrapKey)) === 'joined', 'the password adds a device');
  const restored = await newPhone.sync(null, TODAY);
  check(
    JSON.stringify(restored.state) === JSON.stringify(changed),
    'the new device gets the budget',
  );

  // Laptop: request approved from the phone, same code on both screens.
  const laptopUser = await signedInUser(env, email, keys.authSecret);
  const laptop = device(env, laptopUser);
  await laptop.requestDevice();
  await phone.deviceRequests();
  const onLaptop = await laptop.checkDeviceRequest();
  const [onPhone] = await phone.deviceRequests();
  check(
    onLaptop.state === 'confirm' && onPhone?.code === onLaptop.code,
    'the same 6-digit code shows on both devices',
  );
  await phone.approveDeviceRequest(onPhone.id);
  check((await laptop.checkDeviceRequest()).state === 'paired', 'the approved device joins');
  await laptop.ensureRecoveryKey({ passwordAccount: true, mayRotate: false });
  check(
    (await laptop.recoveryCode()) === recoveryCode,
    'it learns the recovery key from the block shared with the devices',
  );
  check(
    JSON.stringify((await laptop.sync(null, TODAY)).state) === JSON.stringify(changed),
    'and gets the budget',
  );

  // Revocation: the laptop is removed, the data key AND the recovery key change, its sessions fall.
  const laptopId = ((await laptop.status()) as { deviceId: string }).deviceId;
  // Never blocked by the password (E1): the stale seal is deleted, then put back with the password.
  const revoked = await phone.revokeDevice(laptopId);
  const sealAfter = psql(
    `select recovery_seal is null from sync.accounts where user_id = '${userId}'`,
  ).trim();
  check(sealAfter === 't', 'a removal without the password deletes the stale seal');
  const repaired = await phone.ensureRecoveryKey({
    wrapKey: keys.wrapKey,
    passwordAccount: true,
    mayRotate: true,
  });
  check(repaired.state === 'ok', 'the password typed again puts the seal back, same new key');
  let laptopOldKeyRefused = false;
  try {
    await device(env, await signedInUser(env, email, keys.authSecret)).restoreWithRecoveryCode(
      recoveryCode,
    );
  } catch (error) {
    laptopOldKeyRefused = (error as { code?: string }).code === 'wrong-recovery-code';
  }
  check(
    laptopOldKeyRefused && revoked.recoveryCode !== recoveryCode,
    'the recovery key the removed device knew opens nothing any more',
  );
  const afterRevoke = await phone.sync(
    { ...changed, txs: [...changed.txs, fictitiousTx('e2e-2', 'Secret', 990, TODAY)] },
    TODAY,
  );
  check(afterRevoke.uploaded, 'the budget is written again with the new key');
  let refused = false;
  try {
    await laptop.sync(null, TODAY);
  } catch (error) {
    refused = (error as { code?: string }).code === 'revoked';
  }
  check(refused, 'the revoked device is refused');
  check(
    (await newPhone.sync(null, TODAY)).state.txs.some(t => t.id === 'e2e-2'),
    'the remaining device reads the new epoch',
  );
  await newPhone.ensureRecoveryKey({ passwordAccount: true, mayRotate: false });
  check(
    (await newPhone.recoveryCode()) === revoked.recoveryCode,
    'and learns the new recovery key',
  );

  // New recovery code: the old one opens nothing any more; the password still adds devices.
  const renewed = await phone.changeRecovery({ sealWith: keys.wrapKey });
  await phone.sync(afterRevoke.state, TODAY);
  let oldRefused = false;
  try {
    await device(env, await signedInUser(env, email, keys.authSecret)).restoreWithRecoveryCode(
      recoveryCode,
    );
  } catch (error) {
    oldRefused = (error as { code?: string }).code === 'wrong-recovery-code';
  }
  check(
    oldRefused && renewed.recoveryCode !== revoked.recoveryCode,
    'the old recovery code is refused',
  );
  const fourth = device(env, await signedInUser(env, email, keys.authSecret));
  check((await fourth.joinWithPassword(keys.wrapKey)) === 'joined', 'the new seal opens');

  // 2FA turned on: aal1 refused once the cache expires; a 2FA recovery code removes the factor.
  const enrolled = await alice.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'e2e' });
  if (enrolled.error) throw enrolled.error;
  const verified = await alice.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: totp(enrolled.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  const codes = await transport(env, alice)({ method: 'POST', path: '/mfa/recovery-codes' });
  const list = (codes.body as { codes?: string[] }).codes ?? [];
  check(codes.status === 201 && list.length === 10, '10 recovery codes once 2FA is on');
  await wait(11_000);
  const single = await signedInUser(env, email, keys.authSecret);
  const blocked = await transport(env, single)({ method: 'GET', path: '/v0/accounts/mine' });
  check(blocked.status === 401, 'with 2FA on, a session without second factor is refused');
  const singleToken = (await single.auth.getSession()).data.session?.access_token ?? '';
  const asGoogle = withAmr(singleToken, env.JWT_SECRET, ['oauth']);
  const asPassword = withAmr(singleToken, env.JWT_SECRET, ['password']);
  check(
    (await callWithToken(env, asGoogle, '/v0/accounts/mine')) === 200,
    'a Google session (amr oauth) is not asked for the TOTP',
  );
  check(
    (await callWithToken(env, asPassword, '/v0/accounts/mine')) === 401,
    'the same session signed in with the password is (amr password)',
  );
  const googleView = await fetch(`${env.FUNCTIONS_URL}/sync/v0/accounts/mine`, {
    headers: { apikey: env.PUBLISHABLE_KEY ?? env.ANON_KEY, authorization: `Bearer ${asGoogle}` },
  }).then(r => r.json());
  check(
    googleView.recoverySeal === null && googleView.sealWithheld === true,
    'but it does not receive the password seal (M2)',
  );
  const factors = await admin.auth.admin.mfa.listFactors({ userId });
  check(factors.data?.factors.length === 1, 'the TOTP factor is kept');
  const recovered = await transport(
    env,
    single,
  )({
    method: 'POST',
    path: '/mfa/recover',
    body: { code: list[0].toLowerCase() },
  });
  check(recovered.status === 200, 'a 2FA recovery code removes the factor');
  await single.auth.refreshSession();
  const back = await transport(env, single)({ method: 'GET', path: '/v0/accounts/mine' });
  check(back.status === 200, 'the user goes on without the phone');
  const reused = await transport(
    env,
    single,
  )({
    method: 'POST',
    path: '/mfa/recover',
    body: { code: list[1] },
  });
  check(reused.status === 409, 'the other codes went with the factor');

  // Nothing readable on the server.
  const dump = psql(
    "select encode(statement, 'escape') from sync.log_statements union all select encode(version, 'escape') from sync.versions union all select encode(wrap, 'escape') from sync.key_wraps union all select encode(recovery_seal, 'escape') from sync.accounts where recovery_seal is not null union all select encode(record, 'escape') from sync.device_requests",
  );
  check(dump.length > 0, 'the database holds the encrypted objects');
  check(
    !dump.includes(FICTITIOUS_MARKER) && !dump.includes('Pain') && !dump.includes('Secret'),
    'nothing readable in the database',
  );
  check(!dump.includes(password), 'not even the password');

  // Deleting the user deletes the sync data.
  const deleted = await transport(env, again)({ method: 'POST', path: '/account/delete' });
  check(deleted.status === 200, 'the user deletes their account');
  const left = psql(
    `select (select count(*) from sync.accounts where user_id = '${userId}') + (select count(*) from sync.mfa_recovery_codes where user_id = '${userId}')`,
  ).trim();
  check(left === '0', 'the sync data is gone with the account');
  await admin.auth.admin.deleteUser(bobCreated.data.user.id);
  console.log('All checks passed.');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
