/**
 * End-to-end check of Moni accounts against the LOCAL Supabase stack (`npx supabase start`, then
 * `npx supabase functions serve sync`): `npm run supabase:e2e`. Fictitious data only.
 *
 * Scenario: a user signs up and confirms the email (admin API), signs in with a password, sets up TOTP;
 * a device creates the sync account and uploads; a second device restores it with the recovery code;
 * a single-factor session and another user are refused; the database holds nothing readable; deleting
 * the user deletes the sync data.
 */
import { execFileSync } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApiResponse } from '@/features/sync/domain/api';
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

async function main() {
  const env = localStatus();
  const admin = createClient(env.API_URL, env.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `e2e-${Date.now()}@moni.test`;
  const password = 'Fictif-2026-e2e';
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const userId = created.data.user.id;

  // Password only: aal1. The sync refuses it.
  const alice = await signedInUser(env, email, password);
  const firstTry = await transport(env, alice)({ method: 'GET', path: '/v0/accounts/mine' });
  check(firstTry.status === 401, 'a session without second factor is refused');

  // TOTP enrolment, then aal2.
  const enrolled = await alice.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'e2e' });
  if (enrolled.error) throw enrolled.error;
  const verified = await alice.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: totp(enrolled.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  const level = await alice.auth.mfa.getAuthenticatorAssuranceLevel();
  check(level.data?.currentLevel === 'aal2', 'TOTP raises the session to aal2');

  // First device creates the account and uploads a change.
  const phone = device(env, alice);
  const budget = fictitiousBudget(TODAY);
  const { recoveryCode } = await phone.createAccount(budget);
  const changed = { ...budget, txs: [...budget.txs, fictitiousTx('e2e-1', 'Pain', 250, TODAY)] };
  const uploaded = await phone.sync(changed, TODAY);
  check(uploaded.uploaded && uploaded.version === 2, 'the first device uploads version 2');

  // Another user sees nothing.
  const bobEmail = `e2e-bob-${Date.now()}@moni.test`;
  const bobCreated = await admin.auth.admin.createUser({
    email: bobEmail,
    password,
    email_confirm: true,
  });
  if (bobCreated.error) throw bobCreated.error;
  const bob = await signedInUser(env, bobEmail, password);
  const bobFactor = await bob.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'e2e' });
  if (bobFactor.error) throw bobFactor.error;
  await bob.auth.mfa.challengeAndVerify({
    factorId: bobFactor.data.id,
    code: totp(bobFactor.data.totp.secret),
  });
  const bobView = await transport(env, bob)({ method: 'GET', path: '/v0/accounts/mine' });
  check(
    bobView.status === 200 && (bobView.body as { accountId: unknown }).accountId === null,
    'another user does not see the account',
  );

  // New phone: signs in again (password + TOTP), restores with the recovery code.
  const again = await signedInUser(env, email, password);
  await again.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: totp(enrolled.data.totp.secret, Date.now() + 30_000),
  });
  const newPhone = device(env, again);
  await newPhone.restoreWithRecoveryCode(recoveryCode);
  const restored = await newPhone.sync(null, TODAY);
  check(
    JSON.stringify(restored.state) === JSON.stringify(changed),
    'the recovery code restores the budget',
  );

  // Nothing readable on the server.
  const dump = execFileSync(
    'docker',
    [
      'exec',
      `supabase_db_moni`,
      'psql',
      '-U',
      'postgres',
      '-At',
      '-c',
      "select encode(statement, 'escape') from sync.log_statements union all select encode(version, 'escape') from sync.versions union all select encode(wrap, 'escape') from sync.key_wraps",
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  check(dump.length > 0, 'the database holds the encrypted objects');
  check(
    !dump.includes(FICTITIOUS_MARKER) && !dump.includes('Pain'),
    'nothing readable in the database',
  );

  // Deleting the user deletes the sync data.
  const deleted = await transport(env, again)({ method: 'POST', path: '/account/delete' });
  check(deleted.status === 200, 'the user deletes their account');
  const left = execFileSync(
    'docker',
    [
      'exec',
      'supabase_db_moni',
      'psql',
      '-U',
      'postgres',
      '-At',
      '-c',
      `select count(*) from sync.accounts where user_id = '${userId}'`,
    ],
    { encoding: 'utf8' },
  ).trim();
  check(left === '0', 'the sync data is gone with the account');
  await admin.auth.admin.deleteUser(bobCreated.data.user.id);
  console.log('All checks passed.');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
