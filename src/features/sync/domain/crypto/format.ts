/**
 * Format 1 of Moni Sync (draft, see docs/SYNC_PROTOCOLE.md § 4): common prefix, sizes and labels.
 * A reader refuses any unknown format version, suite or object type: never a "best effort" read.
 */
import { ByteReader, concatBytes, u8, utf8 } from './bytes';
import { SyncFormatError } from './errors';

export const MAGIC = Uint8Array.of(0x4d, 0x4e, 0x53, 0x59); // "MNSY"
export const FORMAT_VERSION = 1;
/** Suite 1: AES-256-GCM, HKDF-SHA-256, ECDSA P-256, HPKE DHKEM(P-256)/HKDF-SHA256/AES-256-GCM. */
export const SUITE = 1;
export const PREFIX_LENGTH = 7;

export const ObjectType = {
  Version: 1,
  Statement: 2,
  KeyWrap: 3,
  PairingOffer: 4,
  /** Recovery key sealed with a key derived from the account password (§ 15). */
  RecoverySeal: 5,
  /** Recovery key shared with the active devices under the data key of an epoch (§ 17). */
  RecoveryShare: 6,
} as const;
export type ObjectTypeCode = (typeof ObjectType)[keyof typeof ObjectType];

export const ID_LENGTH = 16;
export const KEY_LENGTH = 32;
export const HASH_LENGTH = 32;
export const PUBLIC_KEY_LENGTH = 65;
export const SIGNATURE_LENGTH = 64;
export const NONCE_LENGTH = 12;
export const TAG_LENGTH = 16;
/** Seed length for P-256 secret keys (FIPS 186-5 A.2.1: 256 + 128 bits, reduced modulo the order). */
export const SECRET_SEED_LENGTH = 48;

export const ZERO_ID = new Uint8Array(ID_LENGTH);
export const ZERO_HASH = new Uint8Array(HASH_LENGTH);

/** Domain-separation label: "MNSY/1/<name>". */
export const label = (name: string): Uint8Array => utf8(`MNSY/${FORMAT_VERSION}/${name}`);

export const prefix = (type: ObjectTypeCode): Uint8Array =>
  concatBytes(MAGIC, u8(FORMAT_VERSION), u8(type), u8(SUITE));

export function readPrefix(reader: ByteReader, expected: ObjectTypeCode): void {
  const magic = reader.bytes(MAGIC.length);
  if (!magic.every((byte, i) => byte === MAGIC[i])) throw new SyncFormatError('magic');
  if (reader.u8() !== FORMAT_VERSION) throw new SyncFormatError('version');
  if (reader.u8() !== expected) throw new SyncFormatError('type');
  if (reader.u8() !== SUITE) throw new SyncFormatError('suite');
}
