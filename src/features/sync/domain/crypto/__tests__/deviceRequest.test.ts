import { deviceRequestCode, deviceRequestCommitment } from '../deviceRequest';
import { fixedBytes, makeDevice } from './fixtures';

describe('device request code', () => {
  const input = {
    record: makeDevice(1).record,
    accountId: fixedBytes(16, 2),
    approverDeviceId: fixedBytes(16, 3),
    requesterNonce: fixedBytes(32, 4),
    approverNonce: fixedBytes(32, 5),
  };

  it('is six digits, the same on both devices', () => {
    const code = deviceRequestCode(input);
    expect(code).toMatch(/^\d{6}$/);
    expect(deviceRequestCode({ ...input })).toBe(code);
  });

  it('changes with each input: record, account, approver and both nonces', () => {
    const code = deviceRequestCode(input);
    const variants = [
      { ...input, record: makeDevice(7).record },
      { ...input, accountId: fixedBytes(16, 8) },
      { ...input, approverDeviceId: fixedBytes(16, 9) },
      { ...input, requesterNonce: fixedBytes(32, 10) },
      { ...input, approverNonce: fixedBytes(32, 11) },
    ];
    for (const variant of variants) expect(deviceRequestCode(variant)).not.toBe(code);
  });

  it('spreads codes evenly enough (no obvious bias over 2000 nonces)', () => {
    const firstDigits = new Array(10).fill(0);
    for (let i = 0; i < 2000; i++) {
      const code = deviceRequestCode({ ...input, approverNonce: fixedBytes(32, 100 + i) });
      firstDigits[Number(code[0])] += 1;
    }
    for (const count of firstDigits) expect(count).toBeGreaterThan(120);
  });

  it('commits to the nonce', () => {
    expect(deviceRequestCommitment(fixedBytes(32, 4))).toHaveLength(32);
    expect(deviceRequestCommitment(fixedBytes(32, 4))).not.toEqual(
      deviceRequestCommitment(fixedBytes(32, 5)),
    );
    expect(() => deviceRequestCommitment(fixedBytes(16, 4))).toThrow();
  });
});
