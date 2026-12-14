import { authMessage, CHALLENGE_LENGTH, signAuth, verifyAuth } from '../auth';
import { checkPairingConfirmation, pairingConfirmation } from '../pairing';
import { fixedBytes, makeDevice } from './fixtures';

describe('pairing confirmation', () => {
  const secret = fixedBytes(32, 1);
  const account = fixedBytes(16, 2);
  const statement = fixedBytes(32, 3);

  it('binds the secret, the account and the ADD_DEVICE statement', () => {
    const mac = pairingConfirmation(secret, account, statement);
    expect(mac).toHaveLength(32);
    expect(checkPairingConfirmation(mac, secret, account, statement)).toBe(true);
    expect(checkPairingConfirmation(mac, fixedBytes(32, 9), account, statement)).toBe(false);
    expect(checkPairingConfirmation(mac, secret, fixedBytes(16, 9), statement)).toBe(false);
    expect(checkPairingConfirmation(mac, secret, account, fixedBytes(32, 9))).toBe(false);
    expect(checkPairingConfirmation(mac.slice(0, 31), secret, account, statement)).toBe(false);
  });
});

describe('device login', () => {
  const device = makeDevice(10);
  const account = fixedBytes(16, 2);
  const challenge = fixedBytes(CHALLENGE_LENGTH, 4);

  it('signs a message bound to the account, the device, the server and the challenge', () => {
    const message = authMessage(account, device.record.deviceId, 'moni-dev', challenge);
    const signature = signAuth(device.secrets.signSecret, message, fixedBytes(32, 5));
    expect(verifyAuth(signature, message, device.record.signPublic)).toBe(true);
    for (const other of [
      authMessage(fixedBytes(16, 9), device.record.deviceId, 'moni-dev', challenge),
      authMessage(account, fixedBytes(16, 9), 'moni-dev', challenge),
      authMessage(account, device.record.deviceId, 'moni-prod', challenge),
      authMessage(account, device.record.deviceId, 'moni-dev', fixedBytes(32, 9)),
    ]) {
      expect(verifyAuth(signature, other, device.record.signPublic)).toBe(false);
    }
    expect(verifyAuth(signature, message, makeDevice(20).record.signPublic)).toBe(false);
  });

  it('refuses an empty server id or a short challenge', () => {
    expect(() => authMessage(account, device.record.deviceId, '', challenge)).toThrow();
    expect(() => authMessage(account, device.record.deviceId, 'x', challenge.slice(1))).toThrow();
  });
});
