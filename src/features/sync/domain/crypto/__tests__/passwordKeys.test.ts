/**
 * Password keys (SYNC_PROTOCOLE § 15). Fast parameters for most tests; one test runs the real cost.
 * @jest-environment node
 */
import { scrypt } from '@noble/hashes/scrypt.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { concatBytes, EMPTY, u8, utf8 } from '../bytes';
import { label } from '../format';
import {
  AUTH_SECRET_PREFIX,
  derivePasswordKeys,
  normalizeEmail,
  PASSWORD_KDF,
  type PasswordKdfParams,
} from '../passwordKeys';
import { hkdf } from '../primitives';

const FAST: PasswordKdfParams = { N: 2 ** 4, r: 8, p: 1 };

/** Supabase rules of the project (supabase/config.jsonc): 10+ characters, lower, upper, digit. */
const meetsSupabaseRules = (secret: string) =>
  secret.length >= 10 &&
  secret.length <= 72 &&
  /[a-z]/.test(secret) &&
  /[A-Z]/.test(secret) &&
  /\d/.test(secret);

describe('password keys', () => {
  it('follows the documented construction (scrypt, then HKDF with two labels)', async () => {
    const keys = await derivePasswordKeys(' Alice@Moni.TEST ', 'Fictif-2026', FAST);
    const master = scrypt(
      utf8('Fictif-2026'),
      concatBytes(label('password-salt'), u8(0), utf8('alice@moni.test')),
      { ...FAST, dkLen: 32 },
    );
    expect(bytesToHex(keys.wrapKey)).toBe(
      bytesToHex(hkdf(master, EMPTY, label('recovery-wrap-key'), 32)),
    );
    const auth = Buffer.from(hkdf(master, EMPTY, label('auth-secret'), 32)).toString('base64url');
    expect(keys.authSecret).toBe(`${AUTH_SECRET_PREFIX}${auth}`);
  });

  it('gives an authSecret that always meets the Supabase password rules', async () => {
    for (let i = 0; i < 40; i++) {
      const { authSecret } = await derivePasswordKeys(`u${i}@moni.test`, `mot-de-passe-${i}`, FAST);
      expect(meetsSupabaseRules(authSecret)).toBe(true);
      expect(authSecret).toHaveLength(47);
    }
  });

  it('depends on the email and the password, never reveals the password', async () => {
    const a = await derivePasswordKeys('a@moni.test', 'Fictif-2026', FAST);
    const b = await derivePasswordKeys('b@moni.test', 'Fictif-2026', FAST);
    const c = await derivePasswordKeys('a@moni.test', 'Fictif-2027', FAST);
    expect(new Set([a.authSecret, b.authSecret, c.authSecret]).size).toBe(3);
    expect(bytesToHex(a.wrapKey)).not.toBe(bytesToHex(b.wrapKey));
    expect(a.authSecret).not.toContain('Fictif');
    // The two outputs are independent: the server's value says nothing about the wrap key.
    expect(a.authSecret).not.toContain(Buffer.from(a.wrapKey).toString('base64url').slice(0, 8));
  });

  it('normalizes the email and the password (NFC)', async () => {
    expect(normalizeEmail('  Bob@Example.ORG ')).toBe('bob@example.org');
    const composed = await derivePasswordKeys('a@moni.test', 'Café-2026-X', FAST);
    const decomposed = await derivePasswordKeys('a@moni.test', 'Café-2026-X', FAST);
    expect(decomposed.authSecret).toBe(composed.authSecret);
  });

  it('refuses an empty email or password', async () => {
    await expect(derivePasswordKeys('', 'x', FAST)).rejects.toThrow();
    await expect(derivePasswordKeys('a@moni.test', '', FAST)).rejects.toThrow();
  });

  it('runs with the production cost (N = 2^15, r = 8, p = 1) and reports progress', async () => {
    expect(PASSWORD_KDF).toEqual({ N: 32768, r: 8, p: 1 });
    const progress: number[] = [];
    const started = Date.now();
    const keys = await derivePasswordKeys('a@moni.test', 'Fictif-2026', PASSWORD_KDF, p =>
      progress.push(p),
    );
    expect(keys.wrapKey).toHaveLength(32);
    expect(progress.length).toBeGreaterThan(0);
    // Generous bound for CI machines: the point is that it stays a matter of seconds at most.
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});
