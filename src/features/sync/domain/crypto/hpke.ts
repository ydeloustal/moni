/**
 * HPKE, base mode, single-shot (RFC 9180): DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-GCM.
 * Moni uses AES-256-GCM (aead_id 0x0002); AES-128-GCM (0x0001) exists only to check the RFC test vectors
 * (appendix A.3.1), which exercise exactly the same code.
 *
 * The ephemeral key is derived from 32 random bytes supplied by the caller (DeriveKeyPair, § 7.1.3), which keeps
 * this module pure and the vectors reproducible. `openFromSharedSecret` lets a browser compute the ECDH itself
 * with a non-extractable Web Crypto key.
 */
import { checkLength, concatBytes, EMPTY, u16, u8, utf8 } from './bytes';
import { SyncCryptoError } from './errors';
import { NONCE_LENGTH, PUBLIC_KEY_LENGTH } from './format';
import {
  aesGcmOpen,
  aesGcmSeal,
  ecdh,
  hkdfExpand,
  hkdfExtract,
  isValidPublicKey,
  isValidSecretKey,
  publicKeyOf,
} from './primitives';

export interface Aead {
  id: number;
  keyLength: number;
}
export const AES_128_GCM: Aead = { id: 0x0001, keyLength: 16 };
export const AES_256_GCM: Aead = { id: 0x0002, keyLength: 32 };

const KEM_ID = 0x0010;
const KDF_ID = 0x0001;
const SECRET_LENGTH = 32;
const HASH_LENGTH = 32;
const MODE_BASE = 0;
const HPKE_V1 = utf8('HPKE-v1');
const KEM_SUITE_ID = concatBytes(utf8('KEM'), u16(KEM_ID));
const hpkeSuiteId = (aead: Aead) =>
  concatBytes(utf8('HPKE'), u16(KEM_ID), u16(KDF_ID), u16(aead.id));

const labeledExtract = (suiteId: Uint8Array, salt: Uint8Array, name: string, ikm: Uint8Array) =>
  hkdfExtract(salt, concatBytes(HPKE_V1, suiteId, utf8(name), ikm));

const labeledExpand = (
  suiteId: Uint8Array,
  prk: Uint8Array,
  name: string,
  info: Uint8Array,
  length: number,
) => hkdfExpand(prk, concatBytes(u16(length), HPKE_V1, suiteId, utf8(name), info), length);

export interface KeyPair {
  secretKey: Uint8Array;
  publicKey: Uint8Array;
}

/** DeriveKeyPair for P-256 (RFC 9180 § 7.1.3), bitmask 0xff. */
export function deriveKeyPair(ikm: Uint8Array): KeyPair {
  if (ikm.length < SECRET_LENGTH) throw new SyncCryptoError();
  const prk = labeledExtract(KEM_SUITE_ID, EMPTY, 'dkp_prk', ikm);
  for (let counter = 0; counter <= 255; counter++) {
    const candidate = labeledExpand(KEM_SUITE_ID, prk, 'candidate', u8(counter), 32);
    if (isValidSecretKey(candidate))
      return { secretKey: candidate, publicKey: publicKeyOf(candidate) };
  }
  throw new SyncCryptoError();
}

function extractAndExpand(dh: Uint8Array, enc: Uint8Array, recipientPublic: Uint8Array) {
  const prk = labeledExtract(KEM_SUITE_ID, EMPTY, 'eae_prk', dh);
  return labeledExpand(
    KEM_SUITE_ID,
    prk,
    'shared_secret',
    concatBytes(enc, recipientPublic),
    SECRET_LENGTH,
  );
}

export interface KeySchedule {
  context: Uint8Array;
  secret: Uint8Array;
  key: Uint8Array;
  baseNonce: Uint8Array;
  exporterSecret: Uint8Array;
}

export function keySchedule(aead: Aead, sharedSecret: Uint8Array, info: Uint8Array): KeySchedule {
  const suiteId = hpkeSuiteId(aead);
  const pskIdHash = labeledExtract(suiteId, EMPTY, 'psk_id_hash', EMPTY);
  const infoHash = labeledExtract(suiteId, EMPTY, 'info_hash', info);
  const context = concatBytes(u8(MODE_BASE), pskIdHash, infoHash);
  const secret = labeledExtract(suiteId, sharedSecret, 'secret', EMPTY);
  return {
    context,
    secret,
    key: labeledExpand(suiteId, secret, 'key', context, aead.keyLength),
    baseNonce: labeledExpand(suiteId, secret, 'base_nonce', context, NONCE_LENGTH),
    exporterSecret: labeledExpand(suiteId, secret, 'exp', context, HASH_LENGTH),
  };
}

export interface Encapsulation {
  enc: Uint8Array;
  sharedSecret: Uint8Array;
}

export function encapsulate(recipientPublic: Uint8Array, ephemeralIkm: Uint8Array): Encapsulation {
  if (!isValidPublicKey(recipientPublic)) throw new SyncCryptoError();
  const ephemeral = deriveKeyPair(checkLength(ephemeralIkm, SECRET_LENGTH, 'ephemeral seed'));
  const dh = ecdh(ephemeral.secretKey, recipientPublic);
  return {
    enc: ephemeral.publicKey,
    sharedSecret: extractAndExpand(dh, ephemeral.publicKey, recipientPublic),
  };
}

/** Single message: sequence number 0, so the nonce is the base nonce. */
export function sealBase(
  aead: Aead,
  recipientPublic: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
  ephemeralIkm: Uint8Array,
): { enc: Uint8Array; ciphertext: Uint8Array } {
  const { enc, sharedSecret } = encapsulate(recipientPublic, ephemeralIkm);
  const schedule = keySchedule(aead, sharedSecret, info);
  return { enc, ciphertext: aesGcmSeal(schedule.key, schedule.baseNonce, aad, plaintext) };
}

/** Opening when the ECDH has been computed elsewhere (for instance by Web Crypto with a non-extractable key). */
export function openFromSharedSecret(
  aead: Aead,
  enc: Uint8Array,
  recipientPublic: Uint8Array,
  dh: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  if (enc.length !== PUBLIC_KEY_LENGTH || dh.length !== SECRET_LENGTH) throw new SyncCryptoError();
  const schedule = keySchedule(aead, extractAndExpand(dh, enc, recipientPublic), info);
  return aesGcmOpen(schedule.key, schedule.baseNonce, aad, ciphertext);
}

export function openBase(
  aead: Aead,
  enc: Uint8Array,
  recipientSecret: Uint8Array,
  info: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
): Uint8Array {
  const dh = ecdh(recipientSecret, enc);
  return openFromSharedSecret(aead, enc, publicKeyOf(recipientSecret), dh, info, aad, ciphertext);
}
