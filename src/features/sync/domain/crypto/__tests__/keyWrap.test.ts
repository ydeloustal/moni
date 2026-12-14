import { SyncCryptoError, SyncFormatError } from '../errors';
import { ZERO_ID } from '../format';
import {
  dataKeyCommitment,
  KEY_WRAP_LENGTH,
  RecipientKind,
  unwrapDataKey,
  wrapDataKey,
} from '../keyWrap';
import { deriveRecoveryKeys } from '../recoveryCode';
import { fixedBytes, makeDevice } from './fixtures';

const accountId = fixedBytes(16, 100);
const sender = makeDevice(10);
const recipient = makeDevice(20);
const attacker = makeDevice(90);
const dataKey = fixedBytes(32, 102);
const commitment = dataKeyCommitment(accountId, 1, dataKey);

const wrapFor = (
  kemPublic: Uint8Array,
  recipientKind: 1 | 2,
  recipientId: Uint8Array,
  key = dataKey,
  by = sender,
) =>
  wrapDataKey({
    header: { accountId, epoch: 1, recipientKind, recipientId, senderDeviceId: by.record.deviceId },
    dataKey: key,
    recipientKemPublic: kemPublic,
    senderSignSecret: by.secrets.signSecret,
    ephemeralSeed: fixedBytes(32, 400),
    signatureEntropy: fixedBytes(32, 401),
  });

const expectations = {
  accountId,
  epoch: 1,
  recipientKind: RecipientKind.Device,
  recipientId: recipient.record.deviceId,
  senderSignPublic: sender.record.signPublic,
  commitment,
  recipientKemSecret: recipient.secrets.kemSecret,
};

describe('key wrap', () => {
  const wrap = wrapFor(recipient.record.kemPublic, RecipientKind.Device, recipient.record.deviceId);

  it('delivers the data key to the intended device', () => {
    expect(wrap.length).toBe(KEY_WRAP_LENGTH);
    expect(unwrapDataKey(wrap, expectations)).toEqual(dataKey);
  });

  it('delivers the data key to the recovery key without knowing RK', () => {
    const recovery = deriveRecoveryKeys(fixedBytes(32, 101));
    const recoveryWrap = wrapFor(recovery.kemPublic, RecipientKind.Recovery, ZERO_ID);
    expect(
      unwrapDataKey(recoveryWrap, {
        ...expectations,
        recipientKind: RecipientKind.Recovery,
        recipientId: ZERO_ID,
        recipientKemSecret: recovery.kemSecret,
      }),
    ).toEqual(dataKey);
  });

  it('refuses a key chosen by a server that knows the recipient public key', () => {
    // The server cannot sign as a member device: a forged wrap fails the signature check.
    const forged = wrapFor(
      recipient.record.kemPublic,
      RecipientKind.Device,
      recipient.record.deviceId,
      fixedBytes(32, 7),
      {
        ...attacker,
        record: { ...attacker.record, deviceId: sender.record.deviceId },
      },
    );
    expect(() => unwrapDataKey(forged, expectations)).toThrow(SyncCryptoError);
  });

  it('refuses a key that does not match the epoch commitment', () => {
    const other = wrapFor(
      recipient.record.kemPublic,
      RecipientKind.Device,
      recipient.record.deviceId,
      fixedBytes(32, 8),
    );
    expect(() => unwrapDataKey(other, expectations)).toThrow(SyncCryptoError);
  });

  it('refuses a wrap for another recipient, epoch or account', () => {
    expect(() =>
      unwrapDataKey(wrap, { ...expectations, recipientId: attacker.record.deviceId }),
    ).toThrow(SyncFormatError);
    expect(() => unwrapDataKey(wrap, { ...expectations, epoch: 2 })).toThrow(SyncFormatError);
    expect(() => unwrapDataKey(wrap, { ...expectations, accountId: fixedBytes(16, 1) })).toThrow(
      SyncFormatError,
    );
  });

  it('fails with the wrong secret key or a modified byte', () => {
    expect(() =>
      unwrapDataKey(wrap, { ...expectations, recipientKemSecret: attacker.secrets.kemSecret }),
    ).toThrow(SyncCryptoError);
    for (const index of [20, 70, 120, 180, KEY_WRAP_LENGTH - 1]) {
      const bytes = wrap.slice();
      bytes[index] ^= 0x01;
      expect(() => unwrapDataKey(bytes, expectations)).toThrow();
    }
  });
});
