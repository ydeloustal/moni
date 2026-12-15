/**
 * PROTOTYPE, not used by the app (docs/PROTOTYPE_PASSKEY_PRF.md): the account key RK sealed by a passkey.
 *
 * A passkey with the WebAuthn PRF extension (W3C WebAuthn Level 3 § 10.1.4) returns, for a given input, a
 * 32-byte secret that only the passkey can compute: HMAC-SHA-256 keyed by a random value created with the
 * credential (CTAP2 `hmac-secret`), over SHA-256("WebAuthn PRF" ‖ 0x00 ‖ input). The passkey is synchronized
 * by its provider (Google Password Manager, iCloud Keychain…), so another device of the same user computes
 * the same secret. Neither Moni nor Supabase ever sees it.
 *
 * Construction (nothing new: the primitives and layout of recoverySeal.ts):
 *   input   = "MNSY/1/passkey-prf-input" ‖ 0x00 ‖ seal_version ‖ account_id        (public, fixed per account)
 *   secret  = PRF(passkey, input)                                                  (32 bytes, from WebAuthn)
 *   wrapKey = HKDF-SHA-256(ikm = secret, salt = empty,
 *                          info = "MNSY/1/passkey-wrap-key" ‖ 0x00 ‖ account_id ‖ credential_id)
 *   seal    = header ‖ nonce ‖ AES-256-GCM(wrapKey, nonce, aad = header, RK)
 *
 * Layout: prefix (7, object type 6, proposal) ‖ account_id (16) ‖ seal_version (1) ‖ credential_id_length
 * (2, big-endian) ‖ credential_id (1 to 1023) ‖ nonce (12) ‖ ciphertext (32 + 16).
 * The whole header is associated data: a seal cannot be moved to another account or another passkey.
 * Seal version 1 = PRF input version 1; a new input (rotation) is a new seal version.
 *
 * Pure: no network, no storage, no randomness (the caller passes the nonce).
 */
import {
  ByteReader,
  checkLength,
  concatBytes,
  EMPTY,
  equalBytes,
  isZero,
  u16,
  u8,
  utf8,
} from '@/features/sync/domain/crypto/bytes';
import { SyncCryptoError, SyncFormatError } from '@/features/sync/domain/crypto/errors';
import {
  FORMAT_VERSION,
  ID_LENGTH,
  KEY_LENGTH,
  label,
  MAGIC,
  NONCE_LENGTH,
  PREFIX_LENGTH,
  SUITE,
  TAG_LENGTH,
} from '@/features/sync/domain/crypto/format';
import { aesGcmOpen, aesGcmSeal, hkdf, sha256 } from '@/features/sync/domain/crypto/primitives';

/** Object type proposed for format 1 (after RecoverySeal = 5). Not registered in format.ts: prototype only. */
export const PASSKEY_SEAL_TYPE = 6;
export const PASSKEY_SEAL_VERSION = 1;
/** WebAuthn: credential ids are at most 1023 bytes. */
export const MAX_CREDENTIAL_ID_LENGTH = 1023;
export const PRF_OUTPUT_LENGTH = 32;

const prefix = (): Uint8Array =>
  concatBytes(MAGIC, u8(FORMAT_VERSION), u8(PASSKEY_SEAL_TYPE), u8(SUITE));

function checkCredentialId(credentialId: Uint8Array): Uint8Array {
  if (
    !(credentialId instanceof Uint8Array) ||
    credentialId.length < 1 ||
    credentialId.length > MAX_CREDENTIAL_ID_LENGTH
  ) {
    throw new SyncFormatError('size', 'credential id must be 1 to 1023 bytes');
  }
  return credentialId;
}

/**
 * The PRF input sent as `prf.eval.first`. Public and stable for an account: any device can ask the passkey
 * for the same secret without reading anything first. The browser or the OS hashes it again with the
 * WebAuthn PRF context (webauthnPrfSalt) before it reaches the authenticator.
 */
export function passkeyPrfInput(
  accountId: Uint8Array,
  sealVersion: number = PASSKEY_SEAL_VERSION,
): Uint8Array {
  return concatBytes(
    label('passkey-prf-input'),
    u8(0),
    u8(sealVersion),
    checkLength(accountId, ID_LENGTH, 'account id'),
  );
}

/** What a WebAuthn client actually sends to the authenticator (hmac-secret salt). For tests and docs only. */
export const webauthnPrfSalt = (input: Uint8Array): Uint8Array =>
  sha256(concatBytes(utf8('WebAuthn PRF'), u8(0), input));

/** The PRF secret must be 32 bytes; an all-zero value is a broken provider, never a key. */
function checkPrfOutput(prfOutput: Uint8Array): Uint8Array {
  checkLength(prfOutput, PRF_OUTPUT_LENGTH, 'PRF output');
  if (isZero(prfOutput)) throw new SyncFormatError('value', 'PRF output is all zeros');
  return prfOutput;
}

export function derivePasskeyWrapKey(
  prfOutput: Uint8Array,
  accountId: Uint8Array,
  credentialId: Uint8Array,
): Uint8Array {
  const info = concatBytes(
    label('passkey-wrap-key'),
    u8(0),
    checkLength(accountId, ID_LENGTH, 'account id'),
    checkCredentialId(credentialId),
  );
  return hkdf(checkPrfOutput(prfOutput), EMPTY, info, KEY_LENGTH);
}

export interface SealWithPasskeyInput {
  accountId: Uint8Array;
  /** Raw credential id (rawId) of the passkey that produced `prfOutput`. */
  credentialId: Uint8Array;
  recoveryKey: Uint8Array;
  /** `clientExtensionResults.prf.results.first` for passkeyPrfInput(accountId). */
  prfOutput: Uint8Array;
  /** 12 random bytes from the system generator. */
  nonce: Uint8Array;
}

function header(accountId: Uint8Array, credentialId: Uint8Array): Uint8Array {
  checkCredentialId(credentialId);
  return concatBytes(
    prefix(),
    checkLength(accountId, ID_LENGTH, 'account id'),
    u8(PASSKEY_SEAL_VERSION),
    u16(credentialId.length),
    credentialId,
  );
}

export function sealWithPasskey(input: SealWithPasskeyInput): Uint8Array {
  const aad = header(input.accountId, input.credentialId);
  const wrapKey = derivePasskeyWrapKey(input.prfOutput, input.accountId, input.credentialId);
  const ciphertext = aesGcmSeal(
    wrapKey,
    checkLength(input.nonce, NONCE_LENGTH, 'nonce'),
    aad,
    checkLength(input.recoveryKey, KEY_LENGTH, 'recovery key'),
  );
  wrapKey.fill(0);
  return concatBytes(aad, input.nonce, ciphertext);
}

export interface ParsedPasskeySeal {
  accountId: Uint8Array;
  sealVersion: number;
  /** Which passkey to ask for (`allowCredentials`). */
  credentialId: Uint8Array;
  header: Uint8Array;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/** Structure only (what the server can check): prefix, version, lengths. */
export function parsePasskeySeal(bytes: Uint8Array): ParsedPasskeySeal {
  const reader = new ByteReader(bytes);
  const magic = reader.bytes(MAGIC.length);
  if (!magic.every((byte, i) => byte === MAGIC[i])) throw new SyncFormatError('magic');
  if (reader.u8() !== FORMAT_VERSION) throw new SyncFormatError('version');
  if (reader.u8() !== PASSKEY_SEAL_TYPE) throw new SyncFormatError('type');
  if (reader.u8() !== SUITE) throw new SyncFormatError('suite');
  const accountId = reader.bytes(ID_LENGTH);
  const sealVersion = reader.u8();
  if (sealVersion !== PASSKEY_SEAL_VERSION) throw new SyncFormatError('version', 'passkey seal');
  const idLength = reader.u16();
  if (idLength < 1 || idLength > MAX_CREDENTIAL_ID_LENGTH) {
    throw new SyncFormatError('size', 'credential id');
  }
  const credentialId = reader.bytes(idLength);
  const headerBytes = reader.consumedSince(0);
  const nonce = reader.bytes(NONCE_LENGTH);
  const ciphertext = reader.bytes(KEY_LENGTH + TAG_LENGTH);
  reader.end();
  return { accountId, sealVersion, credentialId, header: headerBytes, nonce, ciphertext };
}

export const passkeySealLength = (credentialIdLength: number): number =>
  PREFIX_LENGTH + ID_LENGTH + 1 + 2 + credentialIdLength + NONCE_LENGTH + KEY_LENGTH + TAG_LENGTH;

/**
 * RK, or SyncCryptoError for another passkey, another account, a PRF secret computed without user
 * verification (hmac-secret keeps two secrets) or a modified block: one error whatever the cause.
 */
export function openWithPasskey(
  bytes: Uint8Array,
  expected: { accountId: Uint8Array; prfOutput: Uint8Array },
): Uint8Array {
  const parsed = parsePasskeySeal(bytes);
  const accountId = checkLength(expected.accountId, ID_LENGTH, 'account id');
  if (!equalBytes(parsed.accountId, accountId)) throw new SyncCryptoError();
  const wrapKey = derivePasskeyWrapKey(expected.prfOutput, accountId, parsed.credentialId);
  try {
    return aesGcmOpen(wrapKey, parsed.nonce, parsed.header, parsed.ciphertext);
  } finally {
    wrapKey.fill(0);
  }
}
