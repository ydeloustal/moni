/**
 * Thin wrappers over audited pure-JavaScript libraries (@noble/*), identical on iOS, Android and the Web.
 * Nothing here draws randomness: callers pass random bytes (keys, nonces, signature entropy).
 *
 * The same primitives exist in Web Crypto (AES-GCM, ECDSA P-256, ECDH P-256, HKDF): a browser can later keep
 * its keys non-extractable without changing the format (checked by __tests__/webcrypto.test.ts).
 */
import { p256 } from '@noble/curves/nist.js';
import { gcm } from '@noble/ciphers/aes.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { checkLength } from './bytes';
import { SyncCryptoError } from './errors';
import { NONCE_LENGTH, PUBLIC_KEY_LENGTH, SECRET_SEED_LENGTH, SIGNATURE_LENGTH } from './format';

export const sha256 = (data: Uint8Array): Uint8Array => nobleSha256(data);

export const hmacSha256 = (key: Uint8Array, message: Uint8Array): Uint8Array =>
  hmac(nobleSha256, key, message);

export const hkdfExtract = (salt: Uint8Array, ikm: Uint8Array): Uint8Array =>
  extract(nobleSha256, ikm, salt);

export const hkdfExpand = (prk: Uint8Array, info: Uint8Array, length: number): Uint8Array =>
  expand(nobleSha256, prk, info, length);

export const hkdf = (ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number) =>
  hkdfExpand(hkdfExtract(salt, ikm), info, length);

/** AES-GCM with a 96-bit nonce and a 128-bit tag. Key: 32 bytes (16 only for the RFC 9180 test vectors). */
export function aesGcmSeal(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
) {
  checkLength(nonce, NONCE_LENGTH, 'nonce');
  return gcm(key, nonce, aad).encrypt(plaintext);
}

export function aesGcmOpen(
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
) {
  checkLength(nonce, NONCE_LENGTH, 'nonce');
  try {
    return gcm(key, nonce, aad).decrypt(ciphertext);
  } catch {
    throw new SyncCryptoError();
  }
}

/** P-256 secret key from 48 random bytes (FIPS 186-5 A.2.1, as implemented by @noble/curves). */
export function secretKeyFromSeed(seed: Uint8Array): Uint8Array {
  return p256.utils.randomSecretKey(checkLength(seed, SECRET_SEED_LENGTH, 'secret key seed'));
}

export const isValidSecretKey = (secretKey: Uint8Array): boolean =>
  secretKey.length === 32 && p256.utils.isValidSecretKey(secretKey);

/** Uncompressed SEC 1 public key (65 bytes): the format of Web Crypto `exportKey('raw')` and of HPKE. */
export const publicKeyOf = (secretKey: Uint8Array): Uint8Array =>
  p256.getPublicKey(secretKey, false);

export function isValidPublicKey(publicKey: Uint8Array): boolean {
  if (publicKey.length !== PUBLIC_KEY_LENGTH || publicKey[0] !== 0x04) return false;
  try {
    return p256.utils.isValidPublicKey(publicKey, false);
  } catch {
    return false;
  }
}

/**
 * ECDSA P-256 with SHA-256, raw r ‖ s signature (64 bytes, Web Crypto format).
 * RFC 6979 nonce hedged with 32 bytes of caller entropy (fixed in test vectors).
 */
export function sign(secretKey: Uint8Array, message: Uint8Array, entropy: Uint8Array): Uint8Array {
  return p256.sign(message, secretKey, {
    prehash: true,
    lowS: true,
    format: 'compact',
    extraEntropy: checkLength(entropy, 32, 'signature entropy'),
  });
}

/** Accepts high-S signatures: Web Crypto produces them, and identities never depend on signature bytes. */
export function verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  if (signature.length !== SIGNATURE_LENGTH || !isValidPublicKey(publicKey)) return false;
  try {
    return p256.verify(signature, message, publicKey, {
      prehash: true,
      lowS: false,
      format: 'compact',
    });
  } catch {
    return false;
  }
}

/** ECDH P-256: x-coordinate of the shared point (32 bytes), as Web Crypto `deriveBits` and RFC 9180 do. */
export function ecdh(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  if (!isValidPublicKey(publicKey)) throw new SyncCryptoError();
  try {
    return p256.getSharedSecret(secretKey, publicKey, true).slice(1);
  } catch {
    throw new SyncCryptoError();
  }
}
