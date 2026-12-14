/**
 * Data version (docs/SYNC_PROTOCOLE.md § 6): a BudgetState encrypted with AES-256-GCM under the data key of an
 * epoch, the 94-byte header as associated data, and an ECDSA signature of the author device.
 *
 * Nonces (§ 6.1): a fresh 96-bit random nonce for every encryption, supplied by the caller. Never a counter:
 * several devices encrypt with the same key without coordination.
 */
import { ByteReader, checkLength, concatBytes, equalBytes, isZero, u16, u32, u8 } from './bytes';
import { SyncCryptoError, SyncFormatError } from './errors';
import {
  HASH_LENGTH,
  ID_LENGTH,
  KEY_LENGTH,
  NONCE_LENGTH,
  ObjectType,
  prefix,
  PREFIX_LENGTH,
  readPrefix,
  SIGNATURE_LENGTH,
  TAG_LENGTH,
} from './format';
import { aesGcmOpen, aesGcmSeal, sha256, sign, verify } from './primitives';

export const ContentType = { BudgetStateJson: 1 } as const;
export const VERSION_HEADER_LENGTH =
  PREFIX_LENGTH + ID_LENGTH + 4 + 4 + HASH_LENGTH + 2 + 1 + ID_LENGTH + NONCE_LENGTH;
export const MAX_VERSION_SIZE = 16 * 1024 * 1024;

export interface VersionHeader {
  accountId: Uint8Array;
  epoch: number;
  versionNumber: number;
  /** Hash of the parent version; 32 zero bytes for version 1. */
  parentHash: Uint8Array;
  schemaVersion: number;
  contentType: number;
  authorDeviceId: Uint8Array;
  nonce: Uint8Array;
}

function validateHeader(header: VersionHeader): VersionHeader {
  checkLength(header.accountId, ID_LENGTH, 'account id');
  checkLength(header.authorDeviceId, ID_LENGTH, 'author device id');
  checkLength(header.parentHash, HASH_LENGTH, 'parent hash');
  checkLength(header.nonce, NONCE_LENGTH, 'nonce');
  if (!Number.isInteger(header.epoch) || header.epoch < 1)
    throw new SyncFormatError('value', 'epoch');
  if (!Number.isInteger(header.versionNumber) || header.versionNumber < 1) {
    throw new SyncFormatError('value', 'version number');
  }
  if ((header.versionNumber === 1) !== isZero(header.parentHash)) {
    throw new SyncFormatError('value', 'only version 1 has no parent');
  }
  if (!Number.isInteger(header.schemaVersion) || header.schemaVersion < 1) {
    throw new SyncFormatError('value', 'schema version');
  }
  if (header.contentType !== ContentType.BudgetStateJson)
    throw new SyncFormatError('value', 'content type');
  return header;
}

const encodeHeader = (header: VersionHeader): Uint8Array =>
  concatBytes(
    prefix(ObjectType.Version),
    header.accountId,
    u32(header.epoch),
    u32(header.versionNumber),
    header.parentHash,
    u16(header.schemaVersion),
    u8(header.contentType),
    header.authorDeviceId,
    header.nonce,
  );

export interface SealVersionInput {
  header: VersionHeader;
  dataKey: Uint8Array;
  plaintext: Uint8Array;
  authorSignSecret: Uint8Array;
  /** 32 random bytes hedging the ECDSA nonce. */
  signatureEntropy: Uint8Array;
}

export function sealVersion(input: SealVersionInput): Uint8Array {
  const headerBytes = encodeHeader(validateHeader(input.header));
  const ciphertext = aesGcmSeal(
    checkLength(input.dataKey, KEY_LENGTH, 'data key'),
    input.header.nonce,
    headerBytes,
    input.plaintext,
  );
  const signed = concatBytes(headerBytes, ciphertext);
  const bytes = concatBytes(signed, sign(input.authorSignSecret, signed, input.signatureEntropy));
  if (bytes.length > MAX_VERSION_SIZE) throw new SyncFormatError('size', 'version too large');
  return bytes;
}

export interface ParsedVersion {
  header: VersionHeader;
  headerBytes: Uint8Array;
  ciphertext: Uint8Array;
  signature: Uint8Array;
  /** SHA-256(header ‖ ciphertext): the signature is excluded (ECDSA malleability). */
  hash: Uint8Array;
}

/** Structure only: nothing is authenticated yet. */
export function parseVersion(bytes: Uint8Array): ParsedVersion {
  if (bytes.length > MAX_VERSION_SIZE) throw new SyncFormatError('size', 'version too large');
  if (bytes.length < VERSION_HEADER_LENGTH + TAG_LENGTH + SIGNATURE_LENGTH)
    throw new SyncFormatError('truncated');
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.Version);
  const header = validateHeader({
    accountId: reader.bytes(ID_LENGTH),
    epoch: reader.u32(),
    versionNumber: reader.u32(),
    parentHash: reader.bytes(HASH_LENGTH),
    schemaVersion: reader.u16(),
    contentType: reader.u8(),
    authorDeviceId: reader.bytes(ID_LENGTH),
    nonce: reader.bytes(NONCE_LENGTH),
  });
  const headerBytes = reader.consumedSince(0);
  const ciphertext = reader.bytes(reader.remaining - SIGNATURE_LENGTH);
  const signature = reader.bytes(SIGNATURE_LENGTH);
  reader.end();
  return {
    header,
    headerBytes,
    ciphertext,
    signature,
    hash: sha256(concatBytes(headerBytes, ciphertext)),
  };
}

export interface OpenVersionInput {
  accountId: Uint8Array;
  dataKey: Uint8Array;
  /** Signing key of the author, taken from the replayed device log (authorKeyFor). */
  authorSignPublic: Uint8Array;
}

/**
 * Checks, in order: format, account, author signature, decryption. The chain (version number, parent hash) is
 * checked by the caller against the last version it knows.
 */
export function openVersion(bytes: Uint8Array, input: OpenVersionInput) {
  const parsed = parseVersion(bytes);
  if (!equalBytes(parsed.header.accountId, input.accountId))
    throw new SyncFormatError('value', 'account');
  if (!versionSignatureValid(parsed, input.authorSignPublic)) throw new SyncCryptoError();
  const plaintext = aesGcmOpen(
    checkLength(input.dataKey, KEY_LENGTH, 'data key'),
    parsed.header.nonce,
    parsed.headerBytes,
    parsed.ciphertext,
  );
  return { header: parsed.header, plaintext, hash: parsed.hash };
}

/** Signature of the author: lets the server refuse a forged version without being able to read it. */
export const versionSignatureValid = (
  parsed: ParsedVersion,
  authorSignPublic: Uint8Array,
): boolean =>
  verify(parsed.signature, concatBytes(parsed.headerBytes, parsed.ciphertext), authorSignPublic);
