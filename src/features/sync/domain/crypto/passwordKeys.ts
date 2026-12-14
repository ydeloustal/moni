/**
 * Keys derived from the password of an email account (docs/SYNC_PROTOCOLE.md § 15).
 *
 * scrypt (RFC 7914) stretches the password, salted with a Moni label and the normalized email, into a master
 * secret that never leaves this module. HKDF-SHA-256 then splits it into two independent values:
 * - `authSecret`: sent to Supabase Auth INSTEAD of the password, so the server never sees the password;
 * - `wrapKey`: never leaves the device; it seals the account's recovery key (recoverySeal.ts).
 *
 * Pure: no network, no storage, no randomness. Asynchronous only so that the UI stays responsive.
 */
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { toBase64 } from '@/utils/base64';
import { concatBytes, EMPTY, u8, utf8 } from './bytes';
import { KEY_LENGTH, label } from './format';
import { hkdf } from './primitives';

export interface PasswordKdfParams {
  /** CPU and memory cost (power of two). */
  N: number;
  r: number;
  p: number;
}

/**
 * Version 1 parameters: N = 2^15, r = 8, p = 1, i.e. 32 MiB of memory per derivation.
 * Measured on 14/12/2026 with @noble/hashes 2.4.0: 118 ms on Node 24 (V8 with JIT), 7.4 s on Node with
 * `--jitless` (pure interpreter, a pessimistic upper bound for Hermes, which has no JIT either but a faster
 * interpreter). It runs once per sign-in or password change. OWASP's minimum is 2^17 (128 MiB): too slow
 * and too much memory for an entry-level phone without JIT; see docs/SECURITE.md for the trade-off.
 */
export const PASSWORD_KDF: PasswordKdfParams = { N: 2 ** 15, r: 8, p: 1 };

/** Starts every authSecret: one upper-case letter, one lower-case letter and one digit, whatever follows. */
export const AUTH_SECRET_PREFIX = 'Mn1-';

export interface PasswordKeys {
  /** What Supabase Auth receives as the password: 4 + 43 characters, meets its password rules. */
  authSecret: string;
  /** 32 bytes, never sent anywhere. */
  wrapKey: Uint8Array;
}

/** The email is part of the salt: the same password gives different keys for two accounts. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** NFC so that "é" typed as one or two code points gives the same keys (when the engine can normalize). */
const nfc = (text: string): string =>
  typeof text.normalize === 'function' ? text.normalize('NFC') : text;

const base64url = (bytes: Uint8Array): string =>
  toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function derivePasswordKeys(
  email: string,
  password: string,
  params: PasswordKdfParams = PASSWORD_KDF,
  onProgress?: (progress: number) => void,
): Promise<PasswordKeys> {
  const normalized = normalizeEmail(email);
  if (!normalized || !password) throw new Error('Email and password are required.');
  const salt = concatBytes(label('password-salt'), u8(0), utf8(normalized));
  const master = await scryptAsync(utf8(nfc(password)), salt, {
    ...params,
    dkLen: KEY_LENGTH,
    asyncTick: 10,
    onProgress,
  });
  const auth = hkdf(master, EMPTY, label('auth-secret'), KEY_LENGTH);
  const wrapKey = hkdf(master, EMPTY, label('recovery-wrap-key'), KEY_LENGTH);
  master.fill(0);
  return { authSecret: AUTH_SECRET_PREFIX + base64url(auth), wrapKey };
}
