/**
 * When the Moni second factor (TOTP) applies to a session, shared by the app (sign-in steps) and the sync
 * server (docs/SECURITE.md § 2.1, docs/ARCHITECTURE_CLES_COMPTE.md § 4.3). Pure.
 *
 * The TOTP protects the **email + password** sign-in only. A session opened with Google never asks for it:
 * Google's own protections apply. The TOTP factor itself is kept (no protection is ever removed): it is
 * simply not required for a Google session.
 *
 * The session's sign-in methods come from the `amr` claim of the Supabase access token, an array of
 * `{ method, timestamp }` (https://supabase.com/docs/guides/auth/jwt-fields): "password", "oauth" (Google,
 * including the native ID token grant), "otp", "recovery", "magiclink", "totp", "token_refresh"… Each method
 * used in the session adds an entry.
 *
 * Fail closed: the exemption holds only when every first-factor method of the session is "oauth". A
 * password sign-in, an emailed code ("forgotten password" → "recovery"/"otp"), an unknown method or a
 * missing/garbled claim all keep the TOTP required. Mixed accounts (email + Google identities): the TOTP is
 * required for the password sign-in, not for the Google one.
 */

/** Methods that are not a first factor: second factors and refreshes of an existing session. */
const NOT_FIRST_FACTOR = new Set([
  'totp',
  'mfa/totp',
  'mfa/phone',
  'mfa/webauthn',
  'mfa/recovery_code',
  'token_refresh',
]);

/** The sign-in methods of an `amr` claim (entries `{ method }`, or plain strings per RFC 8176). */
export function amrMethods(amr: unknown): string[] | null {
  if (!Array.isArray(amr)) return null;
  const methods: string[] = [];
  for (const entry of amr) {
    const method =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? (entry as { method?: unknown }).method
          : undefined;
    if (typeof method !== 'string') return null;
    methods.push(method);
  }
  return methods;
}

/**
 * Whether the user's verified TOTP factor must be presented (aal2) for a session signed in with `amr`.
 * False only for sessions opened with Google (OAuth) alone.
 */
export function totpAppliesTo(amr: unknown): boolean {
  const methods = amrMethods(amr);
  if (!methods) return true;
  const firstFactors = methods.filter(m => !NOT_FIRST_FACTOR.has(m));
  return firstFactors.length === 0 || firstFactors.some(m => m !== 'oauth');
}
