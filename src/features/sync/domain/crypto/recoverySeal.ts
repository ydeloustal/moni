/**
 * Recovery key sealed by the password (docs/SYNC_PROTOCOLE.md § 15, object type 5).
 *
 * The account's recovery key RK (the one behind the recovery code) is encrypted with AES-256-GCM under the
 * `wrapKey` derived from the password (passwordKeys.ts). The server keeps this opaque block for its owner;
 * a new device of the same user opens it after signing in and joins the account with RK, without QR code or
 * recovery code. The server cannot open it: it never receives the password, nor the wrap key.
 *
 * Layout (84 bytes): prefix (7) ‖ account_id (16) ‖ seal_version (1) ‖ nonce (12) ‖ ciphertext (32 + 16).
 * Associated data: the 24 bytes before the nonce, so a block cannot be moved to another account or read with
 * other parameters. Seal version 1 = password keys of PASSWORD_KDF version 1.
 */
import { ByteReader, checkLength, concatBytes, equalBytes, u8 } from './bytes';
import { SyncCryptoError, SyncFormatError } from './errors';
import {
  ID_LENGTH,
  KEY_LENGTH,
  NONCE_LENGTH,
  ObjectType,
  prefix,
  PREFIX_LENGTH,
  readPrefix,
  TAG_LENGTH,
} from './format';
import { aesGcmOpen, aesGcmSeal } from './primitives';

export const RECOVERY_SEAL_VERSION = 1;
const HEADER_LENGTH = PREFIX_LENGTH + ID_LENGTH + 1;
export const RECOVERY_SEAL_LENGTH = HEADER_LENGTH + NONCE_LENGTH + KEY_LENGTH + TAG_LENGTH;

export interface SealRecoveryInput {
  accountId: Uint8Array;
  recoveryKey: Uint8Array;
  wrapKey: Uint8Array;
  /** 12 random bytes from the system generator. */
  nonce: Uint8Array;
}

export function sealRecoveryKey(input: SealRecoveryInput): Uint8Array {
  const header = concatBytes(
    prefix(ObjectType.RecoverySeal),
    checkLength(input.accountId, ID_LENGTH, 'account id'),
    u8(RECOVERY_SEAL_VERSION),
  );
  const ciphertext = aesGcmSeal(
    checkLength(input.wrapKey, KEY_LENGTH, 'wrap key'),
    checkLength(input.nonce, NONCE_LENGTH, 'nonce'),
    header,
    checkLength(input.recoveryKey, KEY_LENGTH, 'recovery key'),
  );
  return concatBytes(header, input.nonce, ciphertext);
}

export interface ParsedRecoverySeal {
  accountId: Uint8Array;
  header: Uint8Array;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/** Structure only (what the server can check): size, prefix, version. */
export function parseRecoverySeal(bytes: Uint8Array): ParsedRecoverySeal {
  if (bytes.length !== RECOVERY_SEAL_LENGTH) throw new SyncFormatError('size', 'recovery seal');
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.RecoverySeal);
  const accountId = reader.bytes(ID_LENGTH);
  if (reader.u8() !== RECOVERY_SEAL_VERSION) throw new SyncFormatError('version', 'recovery seal');
  const header = reader.consumedSince(0);
  const nonce = reader.bytes(NONCE_LENGTH);
  const ciphertext = reader.bytes(KEY_LENGTH + TAG_LENGTH);
  reader.end();
  return { accountId, header, nonce, ciphertext };
}

/** RK, or SyncCryptoError for a wrong password, another account or a modified block (same error). */
export function openRecoveryKey(
  bytes: Uint8Array,
  expected: { accountId: Uint8Array; wrapKey: Uint8Array },
): Uint8Array {
  const parsed = parseRecoverySeal(bytes);
  if (!equalBytes(parsed.accountId, expected.accountId)) throw new SyncCryptoError();
  return aesGcmOpen(expected.wrapKey, parsed.nonce, parsed.header, parsed.ciphertext);
}
