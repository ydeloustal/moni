import { ByteReader, equalBytes, u64 } from '../bytes';
import { SyncFormatError } from '../errors';
import { isValidPublicKey } from '../primitives';
import {
  decodeRecoveryCode,
  deriveRecoveryKeys,
  encodeRecoveryCode,
  RecoveryCodeError,
} from '../recoveryCode';
import { fixedBytes } from './fixtures';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const codeError = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof RecoveryCodeError) return error.code;
    throw error;
  }
  return undefined;
};

describe('recovery code', () => {
  const key = fixedBytes(32, 1);
  const code = encodeRecoveryCode(key);

  it('is 14 groups of 4 Crockford characters', () => {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('round-trips, including extreme keys', () => {
    for (const k of [key, new Uint8Array(32), new Uint8Array(32).fill(0xff), fixedBytes(32, 77)]) {
      expect(decodeRecoveryCode(encodeRecoveryCode(k))).toEqual(k);
    }
  });

  it('accepts lower case, spaces, and the Crockford look-alikes O, I and L', () => {
    const typed = code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
    expect(decodeRecoveryCode(`  ${typed} `)).toEqual(key);
    expect(decodeRecoveryCode(code.replace(/1/g, 'I'))).toEqual(key);
  });

  it('detects any single-character typo', () => {
    const chars = code.replace(/-/g, '');
    for (let i = 0; i < chars.length; i++) {
      const replacement = CROCKFORD[(CROCKFORD.indexOf(chars[i]) + 1) % 32];
      const typo = chars.slice(0, i) + replacement + chars.slice(i + 1);
      expect(codeError(() => decodeRecoveryCode(typo))).toBeDefined();
    }
  });

  it('reports precise errors', () => {
    const chars = code.replace(/-/g, '');
    expect(codeError(() => decodeRecoveryCode(chars.slice(1)))).toBe('length');
    expect(codeError(() => decodeRecoveryCode('U' + chars.slice(1)))).toBe('character');
    expect(codeError(() => decodeRecoveryCode('1' + chars.slice(1)))).toBe('version');
    const last = chars[chars.length - 1];
    const other = CROCKFORD[(CROCKFORD.indexOf(last) + 1) % 32];
    expect(codeError(() => decodeRecoveryCode(chars.slice(0, -1) + other))).toBe('checksum');
  });

  it('derives two distinct, valid and reproducible recovery key pairs', () => {
    const keys = deriveRecoveryKeys(key);
    expect(deriveRecoveryKeys(key)).toEqual(keys);
    expect(isValidPublicKey(keys.signPublic)).toBe(true);
    expect(isValidPublicKey(keys.kemPublic)).toBe(true);
    expect(equalBytes(keys.signSecret, keys.kemSecret)).toBe(false);
    expect(equalBytes(deriveRecoveryKeys(fixedBytes(32, 2)).signPublic, keys.signPublic)).toBe(
      false,
    );
  });
});

describe('binary reader', () => {
  it('refuses truncated and trailing data', () => {
    const reader = new ByteReader(Uint8Array.of(1, 2, 3));
    expect(reader.u16()).toBe(0x0102);
    expect(() => reader.u16()).toThrow(SyncFormatError);
    expect(() => new ByteReader(Uint8Array.of(1)).end()).toThrow(SyncFormatError);
  });

  it('round-trips 64-bit integers up to the safe limit', () => {
    for (const value of [0, 1, 2 ** 32, 1_797_000_000, Number.MAX_SAFE_INTEGER]) {
      expect(new ByteReader(u64(value)).u64()).toBe(value);
    }
    expect(() => u64(Number.MAX_SAFE_INTEGER + 1)).toThrow(SyncFormatError);
    expect(() => new ByteReader(new Uint8Array(8).fill(0xff)).u64()).toThrow(SyncFormatError);
  });
});
