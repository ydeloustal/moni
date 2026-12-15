/// <reference types="node" />
import { randomBytes } from 'node:crypto';
import {
  createPinRecord,
  FREE_ATTEMPTS,
  NO_THROTTLE,
  parsePinRecord,
  parseThrottle,
  pinFormatError,
  recordFailure,
  remainingWait,
  shouldRelock,
  autoLockLabel,
  DEFAULT_AUTO_LOCK_MS,
  isSessionValid,
  parseAutoLockDelay,
  parseUnlockSession,
  verifyPin,
  waitAfter,
} from '../pin';

const random = (n: number) => new Uint8Array(randomBytes(n));

describe('PIN format', () => {
  it('requires 6 digits and rejects trivial codes', () => {
    expect(pinFormatError('482915')).toBeNull();
    expect(pinFormatError('48291')).toMatch(/6 chiffres/);
    expect(pinFormatError('48291a')).toMatch(/6 chiffres/);
    expect(pinFormatError('111111')).toMatch(/répété/);
    expect(pinFormatError('123456')).toMatch(/suite/);
    expect(pinFormatError('987654')).toMatch(/suite/);
  });
});

describe('PIN hashing', () => {
  it('stores a salted hash, never the PIN, and verifies it', async () => {
    const record = await createPinRecord('482915', random, 2000);
    expect(JSON.stringify(record)).not.toContain('482915');
    expect(await verifyPin('482915', record)).toBe(true);
    expect(await verifyPin('482916', record)).toBe(false);
    const other = await createPinRecord('482915', random, 2000);
    expect(other.hash).not.toBe(record.hash);
  });

  it('refuses to create a weak PIN', async () => {
    await expect(createPinRecord('000000', random, 2000)).rejects.toThrow();
  });

  it('parses stored records defensively', async () => {
    const record = await createPinRecord('482915', random, 2000);
    expect(parsePinRecord(JSON.stringify(record))).toEqual(record);
    expect(parsePinRecord(null)).toBeNull();
    expect(parsePinRecord('{')).toBeNull();
    expect(parsePinRecord(JSON.stringify({ ...record, iterations: 1 }))).toBeNull();
  });
});

describe('throttling', () => {
  it('lets a few attempts through, then waits longer and longer, capped at 15 minutes', () => {
    expect(waitAfter(FREE_ATTEMPTS - 1)).toBe(0);
    expect(waitAfter(FREE_ATTEMPTS)).toBe(30_000);
    expect(waitAfter(FREE_ATTEMPTS + 1)).toBe(60_000);
    expect(waitAfter(50)).toBe(15 * 60_000);
  });

  it('records failures and computes the remaining wait', () => {
    let t = NO_THROTTLE;
    for (let i = 0; i < FREE_ATTEMPTS; i++) t = recordFailure(t, 1000);
    expect(t).toEqual({ failures: FREE_ATTEMPTS, lockedUntil: 31_000 });
    expect(remainingWait(t, 11_000)).toBe(20_000);
    expect(remainingWait(t, 40_000)).toBe(0);
    expect(parseThrottle(JSON.stringify(t))).toEqual(t);
    expect(parseThrottle('garbage')).toEqual(NO_THROTTLE);
  });

  it('re-locks after a minute in the background', () => {
    expect(shouldRelock(null, 10, 60_000)).toBe(false);
    expect(shouldRelock(0, 59_999, 60_000)).toBe(false);
    expect(shouldRelock(0, 60_000, 60_000)).toBe(true);
    // "Immediately": any time in the background is enough.
    expect(shouldRelock(1000, 1000, 0)).toBe(true);
  });
});

describe('automatic lock delay', () => {
  it('reads a known delay and falls back to 5 minutes otherwise', () => {
    expect(parseAutoLockDelay(null)).toBe(DEFAULT_AUTO_LOCK_MS);
    // A PIN from before the setting, no delay stored: one minute, as before.
    expect(parseAutoLockDelay(null, true)).toBe(60_000);
    expect(parseAutoLockDelay('300000', true)).toBe(300_000);
    expect(DEFAULT_AUTO_LOCK_MS).toBe(300_000);
    expect(parseAutoLockDelay('0')).toBe(0);
    expect(parseAutoLockDelay('3600000')).toBe(3_600_000);
    expect(parseAutoLockDelay('')).toBe(DEFAULT_AUTO_LOCK_MS);
    expect(parseAutoLockDelay('12345')).toBe(DEFAULT_AUTO_LOCK_MS);
    expect(parseAutoLockDelay('abc')).toBe(DEFAULT_AUTO_LOCK_MS);
    expect(autoLockLabel(60_000)).toBe('après 1 minute');
  });
});

describe('web unlock session', () => {
  it('holds a deadline only and refuses anything odd', () => {
    expect(parseUnlockSession(null)).toBeNull();
    expect(parseUnlockSession('{')).toBeNull();
    expect(parseUnlockSession('{"v":1,"until":"x"}')).toBeNull();
    expect(parseUnlockSession('{"v":1,"until":5000}')).toEqual({ v: 1, until: 5000 });
  });

  it('is valid until its deadline, never further than the longest delay', () => {
    const session = { v: 1 as const, until: 10_000 };
    expect(isSessionValid(session, 9_999)).toBe(true);
    expect(isSessionValid(session, 10_000)).toBe(false);
    expect(isSessionValid(null, 0)).toBe(false);
    expect(isSessionValid({ v: 1, until: 2 * 3_600_000 }, 0)).toBe(false);
  });
});
