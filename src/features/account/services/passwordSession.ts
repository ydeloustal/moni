/**
 * Keys derived from the password (SYNC_PROTOCOLE § 15), kept IN MEMORY ONLY for the signed-in email account,
 * between the sign-in and the moment this device has joined the sync (or sealed the recovery key).
 * Never written to disk: after a restart, the password is asked again if the device still needs it.
 */
import type { PasswordKeys } from '@/features/sync/domain/crypto/passwordKeys';
import { normalizeEmail } from '@/features/sync/domain/crypto/passwordKeys';

interface Held {
  email: string;
  keys: PasswordKeys;
  /** Older account: Supabase still holds the raw password, to replace by authSecret. */
  upgrade: boolean;
  /** New password (reset) waiting for the second factor before it can be set. */
  pendingReset: boolean;
}

let held: Held | null = null;

export const passwordSession = {
  remember(email: string, keys: PasswordKeys, flags: Partial<Omit<Held, 'email' | 'keys'>> = {}) {
    held = {
      email: normalizeEmail(email),
      keys,
      upgrade: flags.upgrade ?? false,
      pendingReset: flags.pendingReset ?? false,
    };
  },
  /** The keys of this email, if they are still in memory. */
  keysFor(email: string): PasswordKeys | null {
    return held && held.email === normalizeEmail(email) ? held.keys : null;
  },
  current: (): Held | null => held,
  update(flags: Partial<Pick<Held, 'upgrade' | 'pendingReset'>>) {
    if (held) held = { ...held, ...flags };
  },
  clear() {
    if (held) held.keys.wrapKey.fill(0);
    held = null;
  },
};
