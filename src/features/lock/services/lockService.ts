/** Persistence of the lock settings in the platform's secure storage. */
import { secureStorage } from '@/services/secure/secureStorage';
import { randomBytes } from '@/utils/random';
import {
  createPinRecord,
  DEFAULT_AUTO_LOCK_MS,
  LEGACY_AUTO_LOCK_MS,
  needsRehash,
  NO_THROTTLE,
  parseAutoLockDelay,
  parsePinRecord,
  parseThrottle,
  recordFailure,
  remainingWait,
  verifyPin,
  type AutoLockDelay,
  type Throttle,
} from '../domain/pin';
import { clearUnlockSession } from './unlockSession';

const KEYS = {
  pin: 'moni.lock.pin.v1',
  throttle: 'moni.lock.throttle.v1',
  biometrics: 'moni.lock.biometrics.v1',
  autoLock: 'moni.lock.autolock.v1',
} as const;

type Listener = () => void;
const changeListeners = new Set<Listener>();
const lockListeners = new Set<Listener>();

/** Called after any change of the lock settings (PIN added or removed, delay, biometrics). */
export function subscribeLockChanges(listener: Listener): () => void {
  changeListeners.add(listener);
  return () => void changeListeners.delete(listener);
}

function changed() {
  for (const listener of [...changeListeners]) listener();
}

/** Called when the user asks to lock now (the lock gate listens). */
export function subscribeLockRequests(listener: Listener): () => void {
  lockListeners.add(listener);
  return () => void lockListeners.delete(listener);
}

/** "Verrouiller maintenant": forgets the tab's unlocked state and shows the lock screen. */
export function lockNow(): void {
  clearUnlockSession();
  for (const listener of [...lockListeners]) listener();
}

export async function hasPin(): Promise<boolean> {
  return parsePinRecord(await secureStorage.get(KEYS.pin)) !== null;
}

export async function setPin(pin: string): Promise<void> {
  const hadPin = await hasPin();
  const delay = await secureStorage.get(KEYS.autoLock);
  const record = await createPinRecord(pin, randomBytes);
  await secureStorage.set(KEYS.pin, JSON.stringify(record));
  // The delay is written with the PIN: a new PIN gets 5 minutes, an older one keeps its one minute.
  if (delay === null) {
    await secureStorage.set(
      KEYS.autoLock,
      String(hadPin ? LEGACY_AUTO_LOCK_MS : DEFAULT_AUTO_LOCK_MS),
    );
  }
  await secureStorage.set(KEYS.throttle, JSON.stringify(NO_THROTTLE));
  changed();
}

export async function getThrottle(): Promise<Throttle> {
  return parseThrottle(await secureStorage.get(KEYS.throttle));
}

export type PinCheck = { ok: true } | { ok: false; waitMs: number; failures: number };

/** Checks a PIN, counting failures (persisted, so restarting the app does not reset them). */
export async function checkPin(pin: string, now = Date.now()): Promise<PinCheck> {
  const throttle = await getThrottle();
  const wait = remainingWait(throttle, now);
  if (wait > 0) return { ok: false, waitMs: wait, failures: throttle.failures };
  const record = parsePinRecord(await secureStorage.get(KEYS.pin));
  if (record && (await verifyPin(pin, record))) {
    await secureStorage.set(KEYS.throttle, JSON.stringify(NO_THROTTLE));
    if (needsRehash(record)) {
      // Older, slow record: re-hash it now that we have the PIN. A failure only keeps the old record.
      await createPinRecord(pin, randomBytes)
        .then(next => secureStorage.set(KEYS.pin, JSON.stringify(next)))
        .catch(() => undefined);
    }
    return { ok: true };
  }
  const next = recordFailure(throttle, now);
  await secureStorage.set(KEYS.throttle, JSON.stringify(next));
  return { ok: false, waitMs: remainingWait(next, now), failures: next.failures };
}

/** Turns the lock off: the current PIN is required (same waiting times as the lock screen). */
export async function removePin(pin: string, now = Date.now()): Promise<PinCheck> {
  const result = await checkPin(pin, now);
  if (!result.ok) return result;
  await secureStorage.remove(KEYS.pin);
  await secureStorage.remove(KEYS.throttle);
  clearUnlockSession();
  changed();
  return result;
}

export async function resetThrottle(): Promise<void> {
  await secureStorage.set(KEYS.throttle, JSON.stringify(NO_THROTTLE));
}

/** Biometric unlock preference (on by default when the device supports it). */
export async function isBiometricsEnabled(): Promise<boolean> {
  return (await secureStorage.get(KEYS.biometrics)) !== 'off';
}

export async function setBiometricsEnabled(enabled: boolean): Promise<void> {
  await secureStorage.set(KEYS.biometrics, enabled ? 'on' : 'off');
  changed();
}

/**
 * Automatic lock delay. A PIN from before this setting (no delay stored) keeps its one minute; a PIN
 * created since gets 5 minutes by default (written by setPin).
 */
export async function getAutoLockDelay(): Promise<AutoLockDelay> {
  const raw = await secureStorage.get(KEYS.autoLock);
  return parseAutoLockDelay(raw, raw === null && (await hasPin()));
}

export async function setAutoLockDelay(delay: AutoLockDelay): Promise<void> {
  await secureStorage.set(KEYS.autoLock, String(delay));
  changed();
}

/** Removes the PIN (forgotten PIN: only together with erasing all data). */
export async function clearLock(): Promise<void> {
  await Promise.all(Object.values(KEYS).map(k => secureStorage.remove(k)));
  clearUnlockSession();
  changed();
}
