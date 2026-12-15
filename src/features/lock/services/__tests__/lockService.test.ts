import { secureStorage } from '@/services/secure/secureStorage';
import { createPinRecord, FREE_ATTEMPTS, parsePinRecord, PIN_ITERATIONS } from '../../domain/pin';
import {
  checkPin,
  clearLock,
  getAutoLockDelay,
  hasPin,
  isBiometricsEnabled,
  removePin,
  setAutoLockDelay,
  setBiometricsEnabled,
  setPin,
  subscribeLockChanges,
} from '../lockService';

jest.mock('@/services/secure/secureStorage', () => {
  const values = new Map<string, string>();
  return {
    secureStorage: {
      get: async (k: string) => values.get(k) ?? null,
      set: async (k: string, v: string) => void values.set(k, v),
      remove: async (k: string) => void values.delete(k),
      isHardwareBacked: true,
    },
  };
});

jest.mock('@/utils/random', () => ({
  randomBytes: (n: number) => new Uint8Array(n).map((_, i) => (i * 31 + 7) % 256),
}));

jest.setTimeout(60_000);

describe('lock service', () => {
  beforeEach(() => clearLock());

  it('has no PIN until one is created', async () => {
    expect(await hasPin()).toBe(false);
    await setPin('482915');
    expect(await hasPin()).toBe(true);
    expect(await checkPin('482915')).toEqual({ ok: true });
  });

  it('counts failures across checks and makes the user wait', async () => {
    await setPin('482915');
    let last = await checkPin('000001', 1000);
    for (let i = 1; i < FREE_ATTEMPTS; i++) last = await checkPin('000001', 1000);
    expect(last).toEqual({ ok: false, waitMs: 30_000, failures: FREE_ATTEMPTS });
    // Even the right PIN is refused while waiting.
    expect(await checkPin('482915', 2000)).toMatchObject({ ok: false, waitMs: 29_000 });
    expect(await checkPin('482915', 40_000)).toEqual({ ok: true });
  });

  it('re-hashes a slow record from an older version after a successful unlock', async () => {
    const random = (n: number) => new Uint8Array(n).fill(3);
    const old = await createPinRecord('482915', random, PIN_ITERATIONS * 5);
    await secureStorage.set('moni.lock.pin.v1', JSON.stringify(old));
    expect(await checkPin('000001')).toMatchObject({ ok: false });
    expect(parsePinRecord(await secureStorage.get('moni.lock.pin.v1'))?.iterations).toBe(
      PIN_ITERATIONS * 5,
    );
    expect(await checkPin('482915')).toEqual({ ok: true });
    expect(parsePinRecord(await secureStorage.get('moni.lock.pin.v1'))?.iterations).toBe(
      PIN_ITERATIONS,
    );
    expect(await checkPin('482915')).toEqual({ ok: true });
  });

  it('keeps the biometric preference, on by default', async () => {
    expect(await isBiometricsEnabled()).toBe(true);
    await setBiometricsEnabled(false);
    expect(await isBiometricsEnabled()).toBe(false);
  });

  it('keeps the PIN of an existing installation and its one-minute delay until the user chooses', async () => {
    const old = await createPinRecord('482915', n => new Uint8Array(n).fill(5));
    await secureStorage.set('moni.lock.pin.v1', JSON.stringify(old));
    expect(await getAutoLockDelay()).toBe(60_000);
    expect(await hasPin()).toBe(true);
    expect(await checkPin('482915')).toEqual({ ok: true });
    // Changing that PIN keeps the minute too.
    await setPin('739104');
    expect(await getAutoLockDelay()).toBe(60_000);
    await setAutoLockDelay(300_000);
    expect(await getAutoLockDelay()).toBe(300_000);
  });

  it('gives a PIN created now the default delay (5 minutes)', async () => {
    expect(await getAutoLockDelay()).toBe(300_000);
    await setPin('482915');
    expect(await getAutoLockDelay()).toBe(300_000);
    await setAutoLockDelay(0);
    await setPin('739104');
    expect(await getAutoLockDelay()).toBe(0);
  });

  it('turns the lock off only with the current PIN', async () => {
    await setPin('482915');
    expect(await removePin('000001')).toMatchObject({ ok: false, failures: 1 });
    expect(await hasPin()).toBe(true);
    expect(await removePin('482915')).toEqual({ ok: true });
    expect(await hasPin()).toBe(false);
  });

  it('tells the app when the lock settings change', async () => {
    const listener = jest.fn();
    const unsubscribe = subscribeLockChanges(listener);
    await setPin('482915');
    await setAutoLockDelay(0);
    await removePin('482915');
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    await setPin('482915');
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
