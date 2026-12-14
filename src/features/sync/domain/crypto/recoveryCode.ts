/**
 * Recovery code (docs/SYNC_PROTOCOLE.md § 5).
 *
 * Content: 0x01 (code version) ‖ RK (32 random bytes) ‖ 2-byte checksum, written in Crockford base 32:
 * 56 characters shown as 14 groups of 4. RK is never stored: the recovery key pairs are derived from it again
 * whenever they are needed.
 */
import { checkLength, concatBytes, EMPTY, equalBytes, u8 } from './bytes';
import { KEY_LENGTH, label, SECRET_SEED_LENGTH } from './format';
import { hkdf, publicKeyOf, secretKeyFromSeed, sha256 } from './primitives';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_VERSION = 1;
const PAYLOAD_LENGTH = 1 + KEY_LENGTH + 2;
export const RECOVERY_CODE_CHARS = 56;
const GROUP_SIZE = 4;

export type RecoveryCodeErrorCode = 'length' | 'character' | 'version' | 'checksum';

export class RecoveryCodeError extends Error {
  readonly code: RecoveryCodeErrorCode;

  constructor(code: RecoveryCodeErrorCode) {
    super(`Invalid recovery code (${code})`);
    this.name = 'RecoveryCodeError';
    this.code = code;
  }
}

const checksum = (recoveryKey: Uint8Array): Uint8Array =>
  sha256(concatBytes(label('recovery-code'), u8(CODE_VERSION), recoveryKey)).slice(0, 2);

function toBase32(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string): Uint8Array {
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) throw new RecoveryCodeError('character');
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export function encodeRecoveryCode(recoveryKey: Uint8Array): string {
  checkLength(recoveryKey, KEY_LENGTH, 'recovery key');
  const chars = toBase32(concatBytes(u8(CODE_VERSION), recoveryKey, checksum(recoveryKey)));
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += GROUP_SIZE) groups.push(chars.slice(i, i + GROUP_SIZE));
  return groups.join('-');
}

/** Accepts lower case, spaces and dashes; reads O as 0 and I or L as 1 (Crockford). */
export function decodeRecoveryCode(input: string): Uint8Array {
  const normalized = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (normalized.length !== RECOVERY_CODE_CHARS) throw new RecoveryCodeError('length');
  const payload = fromBase32(normalized);
  if (payload.length !== PAYLOAD_LENGTH) throw new RecoveryCodeError('length');
  if (payload[0] !== CODE_VERSION) throw new RecoveryCodeError('version');
  const recoveryKey = payload.slice(1, 1 + KEY_LENGTH);
  if (!equalBytes(payload.slice(1 + KEY_LENGTH), checksum(recoveryKey))) {
    throw new RecoveryCodeError('checksum');
  }
  return recoveryKey;
}

export interface RecoveryKeys {
  signSecret: Uint8Array;
  signPublic: Uint8Array;
  kemSecret: Uint8Array;
  kemPublic: Uint8Array;
}

/** Two distinct key pairs (signature, key exchange) derived from RK with separate labels. */
export function deriveRecoveryKeys(recoveryKey: Uint8Array): RecoveryKeys {
  checkLength(recoveryKey, KEY_LENGTH, 'recovery key');
  const derive = (name: string) =>
    secretKeyFromSeed(hkdf(recoveryKey, EMPTY, label(name), SECRET_SEED_LENGTH));
  const signSecret = derive('recovery-sign');
  const kemSecret = derive('recovery-kem');
  return {
    signSecret,
    signPublic: publicKeyOf(signSecret),
    kemSecret,
    kemPublic: publicKeyOf(kemSecret),
  };
}
