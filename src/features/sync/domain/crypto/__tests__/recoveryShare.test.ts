/**
 * Recovery key shared with the active devices under an epoch's data key (SYNC_PROTOCOLE § 17).
 * @jest-environment node
 */
import { webcrypto } from 'node:crypto';
import { concatBytes, u32, utf8 } from '../bytes';
import { SyncCryptoError, SyncFormatError } from '../errors';
import {
  openRecoveryShare,
  parseRecoveryShare,
  RECOVERY_SHARE_LENGTH,
  recoveryShareKey,
  sealRecoveryShare,
} from '../recoveryShare';
import { fixedBytes } from './fixtures';

describe('recovery key shared under a data key', () => {
  const accountId = fixedBytes(16, 1);
  const recoveryKey = fixedBytes(32, 2);
  const dataKey = fixedBytes(32, 3);
  const shared = sealRecoveryShare({
    accountId,
    epoch: 7,
    dataKey,
    recoveryKey,
    nonce: fixedBytes(12, 4),
  });

  it('is 87 bytes, typed, bound to its account and epoch', () => {
    expect(shared).toHaveLength(RECOVERY_SHARE_LENGTH);
    expect(RECOVERY_SHARE_LENGTH).toBe(87);
    expect(Array.from(shared.slice(0, 7))).toEqual([0x4d, 0x4e, 0x53, 0x59, 1, 6, 1]);
    const parsed = parseRecoveryShare(shared);
    expect(parsed.accountId).toEqual(accountId);
    expect(parsed.epoch).toBe(7);
  });

  it('opens with the data key of its epoch and account only', () => {
    expect(openRecoveryShare(shared, { accountId, dataKey })).toEqual(recoveryKey);
    expect(() => openRecoveryShare(shared, { accountId, dataKey: fixedBytes(32, 9) })).toThrow(
      SyncCryptoError,
    );
    expect(() => openRecoveryShare(shared, { accountId: fixedBytes(16, 9), dataKey })).toThrow(
      SyncCryptoError,
    );
  });

  it('detects any modification, epoch included (key and associated data)', () => {
    for (const index of [10, 22, 25, 26, 30, 50, 86]) {
      const tampered = shared.slice();
      tampered[index] ^= 1;
      expect(() => openRecoveryShare(tampered, { accountId, dataKey })).toThrow(SyncCryptoError);
    }
  });

  it('refuses another size, type or epoch 0', () => {
    expect(() => parseRecoveryShare(shared.slice(1))).toThrow(SyncFormatError);
    const otherType = shared.slice();
    otherType[5] = 5;
    expect(() => parseRecoveryShare(otherType)).toThrow(SyncFormatError);
    const zero = shared.slice();
    zero.set([0, 0, 0, 0], 23);
    expect(() => parseRecoveryShare(zero)).toThrow(SyncFormatError);
    expect(() =>
      sealRecoveryShare({ accountId, epoch: 0, dataKey, recoveryKey, nonce: fixedBytes(12, 4) }),
    ).toThrow(SyncFormatError);
  });

  it('derives a different key per epoch and per account', () => {
    const key = recoveryShareKey(dataKey, accountId, 7);
    expect(recoveryShareKey(dataKey, accountId, 8)).not.toEqual(key);
    expect(recoveryShareKey(dataKey, fixedBytes(16, 9), 7)).not.toEqual(key);
    expect(key).not.toEqual(dataKey);
  });

  it('matches Web Crypto (HKDF-SHA-256 then AES-256-GCM)', async () => {
    const subtle = webcrypto.subtle;
    const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;
    const ikm = await subtle.importKey('raw', buffer(dataKey), 'HKDF', false, ['deriveKey']);
    const key = await subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new ArrayBuffer(0),
        info: buffer(concatBytes(utf8('MNSY/1/recovery-share-key'), accountId, u32(7))),
      },
      ikm,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const parsed = parseRecoveryShare(shared);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: buffer(parsed.nonce), additionalData: buffer(parsed.header) },
      key,
      buffer(parsed.ciphertext),
    );
    expect(new Uint8Array(plain)).toEqual(recoveryKey);
  });
});
