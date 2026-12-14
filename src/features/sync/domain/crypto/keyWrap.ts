/**
 * Key wrap (docs/SYNC_PROTOCOLE.md § 8): the data key of an epoch, encrypted with HPKE for one device or for the
 * recovery key, and signed by the sending device.
 *
 * Why a signature: in base mode HPKE does not authenticate the sender, and the server knows the recipient's
 * public key. Without it, the server could hand a device a data key of its own choosing.
 */
import { ByteReader, checkLength, concatBytes, EMPTY, equalBytes, isZero, u32, u8 } from './bytes';
import { SyncCryptoError, SyncFormatError } from './errors';
import {
  ID_LENGTH,
  KEY_LENGTH,
  label,
  ObjectType,
  prefix,
  PUBLIC_KEY_LENGTH,
  readPrefix,
  SIGNATURE_LENGTH,
  TAG_LENGTH,
} from './format';
import { AES_256_GCM, openBase, openFromSharedSecret, sealBase } from './hpke';
import { sha256, sign, verify } from './primitives';

export const RecipientKind = { Device: 1, Recovery: 2 } as const;
export type RecipientKindCode = (typeof RecipientKind)[keyof typeof RecipientKind];

export interface KeyWrapHeader {
  accountId: Uint8Array;
  epoch: number;
  recipientKind: RecipientKindCode;
  /** Device id, or 16 zero bytes for the recovery key. */
  recipientId: Uint8Array;
  senderDeviceId: Uint8Array;
}

export const KEY_WRAP_CONTEXT_LENGTH = 7 + ID_LENGTH + 4 + 1 + ID_LENGTH + ID_LENGTH;
export const KEY_WRAP_LENGTH =
  KEY_WRAP_CONTEXT_LENGTH + PUBLIC_KEY_LENGTH + KEY_LENGTH + TAG_LENGTH + SIGNATURE_LENGTH;

/** SHA-256("MNSY/1/dk-commit" ‖ account_id ‖ epoch ‖ DK): written in the signed device log. */
export const dataKeyCommitment = (
  accountId: Uint8Array,
  epoch: number,
  dataKey: Uint8Array,
): Uint8Array =>
  sha256(
    concatBytes(
      label('dk-commit'),
      checkLength(accountId, ID_LENGTH, 'account id'),
      u32(epoch),
      checkLength(dataKey, KEY_LENGTH, 'data key'),
    ),
  );

function validateHeader(header: KeyWrapHeader): KeyWrapHeader {
  checkLength(header.accountId, ID_LENGTH, 'account id');
  checkLength(header.recipientId, ID_LENGTH, 'recipient id');
  checkLength(header.senderDeviceId, ID_LENGTH, 'sender device id');
  if (!Number.isInteger(header.epoch) || header.epoch < 1)
    throw new SyncFormatError('value', 'epoch');
  if (header.recipientKind === RecipientKind.Recovery) {
    if (!isZero(header.recipientId)) throw new SyncFormatError('value', 'recovery recipient id');
  } else if (header.recipientKind !== RecipientKind.Device || isZero(header.recipientId)) {
    throw new SyncFormatError('value', 'recipient');
  }
  if (isZero(header.senderDeviceId)) throw new SyncFormatError('value', 'sender');
  return header;
}

const encodeContext = (header: KeyWrapHeader): Uint8Array =>
  concatBytes(
    prefix(ObjectType.KeyWrap),
    header.accountId,
    u32(header.epoch),
    u8(header.recipientKind),
    header.recipientId,
    header.senderDeviceId,
  );

export interface WrapDataKeyInput {
  header: KeyWrapHeader;
  dataKey: Uint8Array;
  recipientKemPublic: Uint8Array;
  senderSignSecret: Uint8Array;
  /** 32 random bytes for the HPKE ephemeral key. */
  ephemeralSeed: Uint8Array;
  signatureEntropy: Uint8Array;
}

export function wrapDataKey(input: WrapDataKeyInput): Uint8Array {
  const context = encodeContext(validateHeader(input.header));
  const { enc, ciphertext } = sealBase(
    AES_256_GCM,
    input.recipientKemPublic,
    context,
    EMPTY,
    checkLength(input.dataKey, KEY_LENGTH, 'data key'),
    input.ephemeralSeed,
  );
  const signed = concatBytes(context, enc, ciphertext);
  return concatBytes(signed, sign(input.senderSignSecret, signed, input.signatureEntropy));
}

export interface ParsedKeyWrap {
  header: KeyWrapHeader;
  context: Uint8Array;
  enc: Uint8Array;
  ciphertext: Uint8Array;
  signature: Uint8Array;
}

export function parseKeyWrap(bytes: Uint8Array): ParsedKeyWrap {
  if (bytes.length !== KEY_WRAP_LENGTH) throw new SyncFormatError('size', 'key wrap');
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.KeyWrap);
  const accountId = reader.bytes(ID_LENGTH);
  const epoch = reader.u32();
  const kind = reader.u8();
  if (kind !== RecipientKind.Device && kind !== RecipientKind.Recovery) {
    throw new SyncFormatError('value', 'recipient kind');
  }
  const header = validateHeader({
    accountId,
    epoch,
    recipientKind: kind,
    recipientId: reader.bytes(ID_LENGTH),
    senderDeviceId: reader.bytes(ID_LENGTH),
  });
  const context = reader.consumedSince(0);
  const enc = reader.bytes(PUBLIC_KEY_LENGTH);
  const ciphertext = reader.bytes(KEY_LENGTH + TAG_LENGTH);
  const signature = reader.bytes(SIGNATURE_LENGTH);
  reader.end();
  return { header, context, enc, ciphertext, signature };
}

export interface UnwrapExpectations {
  accountId: Uint8Array;
  epoch: number;
  recipientKind: RecipientKindCode;
  recipientId: Uint8Array;
  /** Signing key of the sender, which must have been active during the epoch (deviceLog.authorKeyFor). */
  senderSignPublic: Uint8Array;
  /** Commitment of the epoch, read from the replayed device log. */
  commitment: Uint8Array;
}

function checkWrap(bytes: Uint8Array, expected: UnwrapExpectations): ParsedKeyWrap {
  const parsed = parseKeyWrap(bytes);
  const { header } = parsed;
  if (
    !equalBytes(header.accountId, expected.accountId) ||
    header.epoch !== expected.epoch ||
    header.recipientKind !== expected.recipientKind ||
    !equalBytes(header.recipientId, expected.recipientId)
  ) {
    throw new SyncFormatError('value', 'key wrap for another account, epoch or recipient');
  }
  if (!keyWrapSignatureValid(parsed, expected.senderSignPublic)) throw new SyncCryptoError();
  return parsed;
}

/** Signature of the sending device: lets the server refuse a forged wrap without opening it. */
export const keyWrapSignatureValid = (
  parsed: ParsedKeyWrap,
  senderSignPublic: Uint8Array,
): boolean =>
  verify(
    parsed.signature,
    concatBytes(parsed.context, parsed.enc, parsed.ciphertext),
    senderSignPublic,
  );

function checkCommitment(dataKey: Uint8Array, expected: UnwrapExpectations): Uint8Array {
  if (
    !equalBytes(dataKeyCommitment(expected.accountId, expected.epoch, dataKey), expected.commitment)
  ) {
    throw new SyncCryptoError();
  }
  return dataKey;
}

export function unwrapDataKey(
  bytes: Uint8Array,
  expected: UnwrapExpectations & { recipientKemSecret: Uint8Array },
): Uint8Array {
  const parsed = checkWrap(bytes, expected);
  const dataKey = openBase(
    AES_256_GCM,
    parsed.enc,
    expected.recipientKemSecret,
    parsed.context,
    EMPTY,
    parsed.ciphertext,
  );
  return checkCommitment(dataKey, expected);
}

/**
 * Same check when the ECDH is computed outside this module, e.g. by Web Crypto with a non-extractable key:
 * `computeDh` receives the ephemeral public key (65 bytes) and returns the 32-byte x-coordinate.
 */
export async function unwrapDataKeyWithDh(
  bytes: Uint8Array,
  expected: UnwrapExpectations & { recipientKemPublic: Uint8Array },
  computeDh: (ephemeralPublic: Uint8Array) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const parsed = checkWrap(bytes, expected);
  const dh = await computeDh(parsed.enc);
  const dataKey = openFromSharedSecret(
    AES_256_GCM,
    parsed.enc,
    expected.recipientKemPublic,
    dh,
    parsed.context,
    EMPTY,
    parsed.ciphertext,
  );
  return checkCommitment(dataKey, expected);
}
