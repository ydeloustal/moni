/**
 * Storage of the Supabase session (access and refresh tokens) in the system keychain, never in plain files.
 * A session is larger than what a keychain item comfortably holds on Android, so values are cut into
 * chunks: `<key>.n` holds the number of chunks, `<key>.0`, `<key>.1`… the content.
 */
import { secureStorage } from '@/services/secure/secureStorage';

const CHUNK = 1800;
/** Keychain keys only accept [A-Za-z0-9._-]. */
const safe = (key: string) => `moni.auth.${key.replace(/[^A-Za-z0-9._-]/g, '_')}`;

export const secureSessionStorage = {
  async getItem(key: string): Promise<string | null> {
    const base = safe(key);
    const count = Number(await secureStorage.get(`${base}.n`));
    if (!Number.isInteger(count) || count <= 0) return null;
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => secureStorage.get(`${base}.${i}`)),
    );
    return parts.every(p => p !== null) ? parts.join('') : null;
  },

  async setItem(key: string, value: string): Promise<void> {
    await this.removeItem(key);
    const base = safe(key);
    const parts = value.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g')) ?? [''];
    for (const [i, part] of parts.entries()) await secureStorage.set(`${base}.${i}`, part);
    await secureStorage.set(`${base}.n`, String(parts.length));
  },

  async removeItem(key: string): Promise<void> {
    const base = safe(key);
    const count = Number(await secureStorage.get(`${base}.n`));
    await secureStorage.remove(`${base}.n`);
    if (Number.isInteger(count) && count > 0) {
      await Promise.all(
        Array.from({ length: count }, (_, i) => secureStorage.remove(`${base}.${i}`)),
      );
    }
  },
};
