/**
 * PROTOTYPE (docs/PROTOTYPE_PASSKEY_PRF.md): WebAuthn options and responses in their JSON form
 * (WebAuthn L3 `PublicKeyCredentialCreationOptionsJSON` / `…RequestOptionsJSON`, binary as base64url).
 *
 * Android's Credential Manager takes exactly this JSON (`requestJson`) and returns the response as JSON; the
 * iOS bridge of this prototype accepts and returns the same shapes, so that one tested parser reads all three
 * platforms. Pure: no randomness (challenge and user id come from the caller).
 */

const B64URL = /^[A-Za-z0-9_-]*$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[n & 63];
  }
  return out;
}

/** Strict: only the URL-safe alphabet, padding tolerated (some providers add it), no impossible length. */
export function fromBase64Url(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '');
  if (!B64URL.test(clean) || clean.length % 4 === 1) throw new Error('Invalid base64url');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    let n = 0;
    for (let j = 0; j < 4; j++) n = (n << 6) | (j < chunk.length ? ALPHABET.indexOf(chunk[j]) : 0);
    out.push((n >> 16) & 255);
    if (chunk.length > 2) out.push((n >> 8) & 255);
    if (chunk.length > 3) out.push(n & 255);
  }
  return Uint8Array.from(out);
}

export interface PrfCreationParams {
  /** Relying party id: `ydeloustal.fr` in production, `localhost` for the local web test. */
  rpId: string;
  rpName: string;
  /** 16 random bytes (never personal data); the same id replaces an older passkey at most providers. */
  userId: Uint8Array;
  /** Shown in the passkey picker, e.g. the account e-mail or "Moni". */
  userName: string;
  challenge: Uint8Array;
  prfInput: Uint8Array;
  /** Passkeys already created for this account, so that the provider does not create a duplicate. */
  excludeCredentialIds?: Uint8Array[];
}

/** Creation options: discoverable passkey, user verification REQUIRED (hmac-secret has one secret per UV state). */
export function creationOptionsJson(params: PrfCreationParams) {
  return {
    challenge: toBase64Url(params.challenge),
    rp: { id: params.rpId, name: params.rpName },
    user: { id: toBase64Url(params.userId), name: params.userName, displayName: params.userName },
    // ES256 first (every platform), then RS256 for old Windows Hello.
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },
      { type: 'public-key', alg: -257 },
    ],
    timeout: 120000,
    attestation: 'none',
    excludeCredentials: (params.excludeCredentialIds ?? []).map(id => ({
      type: 'public-key',
      id: toBase64Url(id),
    })),
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
    extensions: { prf: { eval: { first: toBase64Url(params.prfInput) } } },
  };
}

export interface PrfRequestParams {
  rpId: string;
  challenge: Uint8Array;
  /** The passkeys whose seals the server holds for this account (`allowCredentials`). */
  credentialIds: Uint8Array[];
  prfInput: Uint8Array;
}

export function requestOptionsJson(params: PrfRequestParams) {
  return {
    challenge: toBase64Url(params.challenge),
    rpId: params.rpId,
    timeout: 120000,
    userVerification: 'required',
    allowCredentials: params.credentialIds.map(id => ({ type: 'public-key', id: toBase64Url(id) })),
    extensions: { prf: { eval: { first: toBase64Url(params.prfInput) } } },
  };
}

export interface PrfCredentialResult {
  credentialId: Uint8Array;
  /** Registration only: `prf.enabled` (null when the provider says nothing: treat as unsupported). */
  prfEnabled: boolean | null;
  /** `prf.results.first`, null when the provider gave no result (always possible at registration). */
  prfFirst: Uint8Array | null;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads a `RegistrationResponseJSON` or `AuthenticationResponseJSON` (as a string or an object).
 * Tolerates both string and byte-array encodings of the PRF result, as returned by some bridges.
 */
export function readPrfResponse(response: string | Json): PrfCredentialResult {
  const json: unknown = typeof response === 'string' ? JSON.parse(response) : response;
  if (!isObject(json)) throw new Error('Invalid WebAuthn response');
  const rawId = typeof json.rawId === 'string' ? json.rawId : json.id;
  if (typeof rawId !== 'string' || rawId.length === 0) throw new Error('Missing credential id');
  const extensions = isObject(json.clientExtensionResults) ? json.clientExtensionResults : {};
  const prf = isObject(extensions.prf) ? extensions.prf : null;
  const results = prf && isObject(prf.results) ? prf.results : null;
  const first = results?.first;
  let prfFirst: Uint8Array | null = null;
  if (typeof first === 'string') prfFirst = fromBase64Url(first);
  else if (Array.isArray(first)) prfFirst = Uint8Array.from(first as number[]);
  return {
    credentialId: fromBase64Url(rawId),
    prfEnabled: prf && typeof prf.enabled === 'boolean' ? prf.enabled : null,
    prfFirst,
  };
}
