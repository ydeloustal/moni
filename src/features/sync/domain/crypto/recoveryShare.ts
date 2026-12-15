/**
 * Recovery key shared with the account's active devices (docs/SYNC_PROTOCOLE.md § 17, object type 6).
 *
 * Since 15/12/2026 every linked device keeps the account's recovery key RK (docs/ARCHITECTURE_CLES_COMPTE.md
 * § 4.1): to put the password seal back, to show the recovery kit again, to rotate it at a revocation. A
 * device that did not create or recover the account learns RK from this block: RK encrypted with AES-256-GCM
 * under a key derived (HKDF-SHA-256) from the data key of an epoch. Exactly the devices that hold that data
 * key can open it: the active members of the epoch (and whoever holds RK, which opens the epoch's recovery
 * wrap). A revoked device never receives the data key of the next epoch, so it never reads a block made for
 * it. No new primitive: AES-256-GCM and HKDF-SHA-256, as for the password seal (§ 15).
 *
 * Layout (87 bytes): prefix (7) ‖ account_id (16) ‖ epoch (u32, 4) ‖ nonce (12) ‖ ciphertext (32 + 16).
 * Key: HKDF(DK_epoch, empty salt, "MNSY/1/recovery-share-key" ‖ account_id ‖ epoch, 32).
 * Associated data: the 27 bytes before the nonce (account and epoch cannot be changed).
 *
 * The server keeps the latest block of the account; it checks only the structure. A device trusts what it
 * opens only if the keys derived from it are the recovery keys of the signed log (syncClient).
 */
import { ByteReader, checkLength, concatBytes, equalBytes, u32 } from './bytes';
import { SyncCryptoError, SyncFormatError } from './errors';
import {
  ID_LENGTH,
  KEY_LENGTH,
  label,
  NONCE_LENGTH,
  ObjectType,
  prefix,
  PREFIX_LENGTH,
  readPrefix,
  TAG_LENGTH,
} from './format';
import { aesGcmOpen, aesGcmSeal, hkdf } from './primitives';

const HEADER_LENGTH = PREFIX_LENGTH + ID_LENGTH + 4;
export const RECOVERY_SHARE_LENGTH = HEADER_LENGTH + NONCE_LENGTH + KEY_LENGTH + TAG_LENGTH;

function checkEpoch(epoch: number): number {
  if (!Number.isInteger(epoch) || epoch < 1 || epoch > 0xffffffff) {
    throw new SyncFormatError('value', 'epoch');
  }
  return epoch;
}

/** The AES-256-GCM key of the block, bound to the account and the epoch. */
export function recoveryShareKey(
  dataKey: Uint8Array,
  accountId: Uint8Array,
  epoch: number,
): Uint8Array {
  return hkdf(
    checkLength(dataKey, KEY_LENGTH, 'data key'),
    new Uint8Array(0),
    concatBytes(
      label('recovery-share-key'),
      checkLength(accountId, ID_LENGTH, 'account id'),
      u32(checkEpoch(epoch)),
    ),
    KEY_LENGTH,
  );
}

export interface SealRecoveryShareInput {
  accountId: Uint8Array;
  epoch: number;
  /** Data key of `epoch`. */
  dataKey: Uint8Array;
  recoveryKey: Uint8Array;
  /** 12 random bytes from the system generator. */
  nonce: Uint8Array;
}

export function sealRecoveryShare(input: SealRecoveryShareInput): Uint8Array {
  const header = concatBytes(
    prefix(ObjectType.RecoveryShare),
    checkLength(input.accountId, ID_LENGTH, 'account id'),
    u32(checkEpoch(input.epoch)),
  );
  const ciphertext = aesGcmSeal(
    recoveryShareKey(input.dataKey, input.accountId, input.epoch),
    checkLength(input.nonce, NONCE_LENGTH, 'nonce'),
    header,
    checkLength(input.recoveryKey, KEY_LENGTH, 'recovery key'),
  );
  return concatBytes(header, input.nonce, ciphertext);
}

export interface ParsedRecoveryShare {
  accountId: Uint8Array;
  epoch: number;
  header: Uint8Array;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/** Structure only (what the server can check): size, prefix, epoch. */
export function parseRecoveryShare(bytes: Uint8Array): ParsedRecoveryShare {
  if (bytes.length !== RECOVERY_SHARE_LENGTH) throw new SyncFormatError('size', 'recovery share');
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.RecoveryShare);
  const accountId = reader.bytes(ID_LENGTH);
  const epoch = reader.u32();
  if (epoch < 1) throw new SyncFormatError('value', 'epoch');
  const header = reader.consumedSince(0);
  const nonce = reader.bytes(NONCE_LENGTH);
  const ciphertext = reader.bytes(KEY_LENGTH + TAG_LENGTH);
  reader.end();
  return { accountId, epoch, header, nonce, ciphertext };
}

/**
 * RK, or SyncCryptoError for another account, another epoch's key or a modified block (same error).
 * `dataKey` must be the data key of the block's epoch.
 */
export function openRecoveryShare(
  bytes: Uint8Array,
  expected: { accountId: Uint8Array; dataKey: Uint8Array },
): Uint8Array {
  const parsed = parseRecoveryShare(bytes);
  if (!equalBytes(parsed.accountId, expected.accountId)) throw new SyncCryptoError();
  return aesGcmOpen(
    recoveryShareKey(expected.dataKey, parsed.accountId, parsed.epoch),
    parsed.nonce,
    parsed.header,
    parsed.ciphertext,
  );
}
