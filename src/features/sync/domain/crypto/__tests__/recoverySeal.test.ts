import { SyncCryptoError, SyncFormatError } from '../errors';
import {
  openRecoveryKey,
  parseRecoverySeal,
  RECOVERY_SEAL_LENGTH,
  sealRecoveryKey,
} from '../recoverySeal';
import { fixedBytes } from './fixtures';

describe('recovery key sealed by the password', () => {
  const accountId = fixedBytes(16, 1);
  const recoveryKey = fixedBytes(32, 2);
  const wrapKey = fixedBytes(32, 3);
  const sealed = sealRecoveryKey({ accountId, recoveryKey, wrapKey, nonce: fixedBytes(12, 4) });

  it('is 84 bytes, typed and bound to its account', () => {
    expect(sealed).toHaveLength(RECOVERY_SEAL_LENGTH);
    expect(RECOVERY_SEAL_LENGTH).toBe(84);
    expect(Array.from(sealed.slice(0, 7))).toEqual([0x4d, 0x4e, 0x53, 0x59, 1, 5, 1]);
    expect(parseRecoverySeal(sealed).accountId).toEqual(accountId);
  });

  it('opens with the right wrap key and account only', () => {
    expect(openRecoveryKey(sealed, { accountId, wrapKey })).toEqual(recoveryKey);
    expect(() => openRecoveryKey(sealed, { accountId, wrapKey: fixedBytes(32, 9) })).toThrow(
      SyncCryptoError,
    );
    expect(() => openRecoveryKey(sealed, { accountId: fixedBytes(16, 9), wrapKey })).toThrow(
      SyncCryptoError,
    );
  });

  it('detects any modification, including of the account id (associated data)', () => {
    for (const index of [10, 20, 30, 60, 83]) {
      const tampered = sealed.slice();
      tampered[index] ^= 1;
      const fn = () =>
        openRecoveryKey(tampered, {
          accountId: parseRecoverySeal(tampered).accountId,
          wrapKey,
        });
      expect(fn).toThrow(SyncCryptoError);
    }
  });

  it('refuses another size, type or seal version', () => {
    expect(() => parseRecoverySeal(sealed.slice(1))).toThrow(SyncFormatError);
    const otherType = sealed.slice();
    otherType[5] = 3;
    expect(() => parseRecoverySeal(otherType)).toThrow(SyncFormatError);
    const otherVersion = sealed.slice();
    otherVersion[23] = 2;
    expect(() => parseRecoverySeal(otherVersion)).toThrow(SyncFormatError);
  });

  it('uses a fresh nonce for each seal', () => {
    const again = sealRecoveryKey({ accountId, recoveryKey, wrapKey, nonce: fixedBytes(12, 5) });
    expect(Buffer.from(again).equals(Buffer.from(sealed))).toBe(false);
    expect(openRecoveryKey(again, { accountId, wrapKey })).toEqual(recoveryKey);
  });
});
