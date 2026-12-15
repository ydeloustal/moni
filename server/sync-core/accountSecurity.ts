/**
 * Second factor rules of the Moni API, shared by the tests and the Supabase Edge Function
 * (docs/SECURITE.md § 2FA):
 * - the second factor (TOTP) is optional: a session at level aal2 is required only from users who have a
 *   verified factor (read through the Supabase admin API, cached for a few seconds), and only when the
 *   session was not opened with Google: the TOTP protects the password sign-in (`amr` claim,
 *   src/features/sync/domain/secondFactor.ts). A Google session never needs it; the factor stays in place;
 * - 2FA recovery codes: 10 high-entropy codes generated when the user asks (after enabling the factor),
 *   shown once, stored as SHA-256 hashes. One code, typed at the second-factor step (aal1 session), deletes
 *   the user's TOTP factors so that they can sign in again without their phone.
 *
 * No I/O of its own: the factors go through MfaAdmin, the codes through RecoveryCodeStore.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { isObject, type ApiResponse } from '@/features/sync/domain/api';
import { totpAppliesTo } from '@/features/sync/domain/secondFactor';

export interface MfaAdmin {
  /** Ids of the user's verified TOTP factors. */
  verifiedFactors(userId: string): Promise<string[]>;
  /** Deletes a factor (Supabase then signs the user out everywhere). */
  deleteFactor(userId: string, factorId: string): Promise<void>;
}

export interface RecoveryCodeStore {
  /** Replaces all the user's codes. */
  replace(userId: string, hashes: string[]): Promise<void>;
  /** Deletes the code and returns true when it existed: a code works once. */
  consume(userId: string, hash: string): Promise<boolean>;
  count(userId: string): Promise<number>;
  clear(userId: string): Promise<void>;
}

export type AssuranceLevel = 'aal1' | 'aal2';

export interface AccountSecurityOptions {
  mfa: MfaAdmin;
  codes: RecoveryCodeStore;
  random: (length: number) => Uint8Array;
  /** Milliseconds. */
  now: () => number;
  /** How long "has a second factor" is remembered per user (default 10 s). */
  cacheMs?: number;
}

export const RECOVERY_CODE_COUNT = 10;
export const MFA_ROUTES = {
  codes: '/mfa/recovery-codes',
  deleteCodes: '/mfa/recovery-codes/delete',
  recover: '/mfa/recover',
} as const;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 10 random bytes = 80 bits = 16 Crockford characters, shown as XXXX-XXXX-XXXX-XXXX. */
function newCode(bytes: Uint8Array): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  const chars = (bits.match(/.{5}/g) ?? []).map(b => CROCKFORD[parseInt(b, 2)]).join('');
  return (chars.match(/.{4}/g) ?? []).join('-');
}

/** Same reading rules as the recovery code: case, spaces and dashes ignored, O = 0, I = L = 1. */
export const normalizeMfaCode = (code: string): string =>
  code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

/** No salt nor stretching: 80 random bits cannot be guessed, and each user's set is distinct. */
export const hashMfaCode = (code: string): string =>
  bytesToHex(
    sha256(new TextEncoder().encode(`moni/mfa-recovery-code/1:${normalizeMfaCode(code)}`)),
  );

const reply = (status: number, body: unknown): ApiResponse => ({ status, body });

export function createAccountSecurity(options: AccountSecurityOptions) {
  const cacheMs = options.cacheMs ?? 10_000;
  const cache = new Map<string, { value: boolean; at: number }>();

  async function hasSecondFactor(userId: string, fresh = false): Promise<boolean> {
    const cached = cache.get(userId);
    if (!fresh && cached && options.now() - cached.at < cacheMs) return cached.value;
    const value = (await options.mfa.verifiedFactors(userId)).length > 0;
    cache.set(userId, { value, at: options.now() });
    return value;
  }

  /**
   * Whether a session at `aal`, signed in with the methods of its `amr` claim, may use `path`. The 2FA
   * recovery route accepts aal1 by design. A missing or unreadable `amr` counts as a password sign-in.
   */
  async function allows(
    userId: string,
    aal: AssuranceLevel,
    path: string,
    amr?: unknown,
  ): Promise<boolean> {
    if (aal === 'aal2' || path === MFA_ROUTES.recover) return true;
    if (!totpAppliesTo(amr)) return true;
    return !(await hasSecondFactor(userId));
  }

  /** Answers the /mfa/* routes; null for any other path. */
  async function handle(
    request: { method: string; path: string; body?: unknown },
    user: { userId: string; aal: AssuranceLevel },
  ): Promise<ApiResponse | null> {
    const { userId, aal } = user;
    const key = `${request.method} ${request.path}`;
    if (key === `GET ${MFA_ROUTES.codes}`) {
      return reply(200, { remaining: await options.codes.count(userId) });
    }
    if (key === `POST ${MFA_ROUTES.codes}`) {
      if (aal !== 'aal2' || !(await hasSecondFactor(userId, true))) {
        return reply(403, { error: 'forbidden', detail: 'enable the second factor first' });
      }
      const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => newCode(options.random(10)));
      await options.codes.replace(userId, codes.map(hashMfaCode));
      return reply(201, { codes });
    }
    if (key === `POST ${MFA_ROUTES.deleteCodes}`) {
      if (aal !== 'aal2' && (await hasSecondFactor(userId, true))) {
        return reply(403, { error: 'forbidden' });
      }
      await options.codes.clear(userId);
      return reply(200, { deleted: true });
    }
    if (key === `POST ${MFA_ROUTES.recover}`) {
      const code = isObject(request.body) ? request.body.code : undefined;
      if (typeof code !== 'string' || code.length > 64) {
        return reply(400, { error: 'bad-request', detail: 'code' });
      }
      const factors = await options.mfa.verifiedFactors(userId);
      if (factors.length === 0) {
        return reply(409, { error: 'conflict', detail: 'no second factor' });
      }
      if (!(await options.codes.consume(userId, hashMfaCode(code)))) {
        return reply(403, { error: 'forbidden', detail: 'wrong code' });
      }
      for (const factor of factors) await options.mfa.deleteFactor(userId, factor);
      // The remaining codes belonged to the deleted factor.
      await options.codes.clear(userId);
      cache.delete(userId);
      return reply(200, { recovered: true });
    }
    return null;
  }

  /**
   * M2: a session exempted from the TOTP because it was opened with Google (aal1, amr "oauth") on an
   * account that has a TOTP factor gets no password seal: whoever takes over the mailbox, then a Google
   * account linked to it, would otherwise get the seal without the second factor and attack the password
   * offline. Such a session still syncs (the devices' own keys), it only cannot read the seal.
   */
  async function withholdsSeal(userId: string, aal: AssuranceLevel, amr?: unknown) {
    if (aal === 'aal2' || totpAppliesTo(amr)) return false;
    return hasSecondFactor(userId);
  }

  return {
    allows,
    handle,
    hasSecondFactor,
    withholdsSeal,
    forget: (userId: string) => cache.delete(userId),
  };
}

export type AccountSecurity = ReturnType<typeof createAccountSecurity>;

/** In-memory RecoveryCodeStore, for the tests. */
export function memoryRecoveryCodes(): RecoveryCodeStore & { hashes: Map<string, Set<string>> } {
  const hashes = new Map<string, Set<string>>();
  return {
    hashes,
    async replace(userId, list) {
      hashes.set(userId, new Set(list));
    },
    async consume(userId, hash) {
      return hashes.get(userId)?.delete(hash) ?? false;
    },
    async count(userId) {
      return hashes.get(userId)?.size ?? 0;
    },
    async clear(userId) {
      hashes.delete(userId);
    },
  };
}
