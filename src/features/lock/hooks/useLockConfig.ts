import { useEffect, useState } from 'react';
import type { AutoLockDelay } from '../domain/pin';
import { getAutoLockDelay, hasPin, subscribeLockChanges } from '../services/lockService';

export interface LockConfig {
  /** A PIN is set: the lock is on. */
  pin: boolean;
  delayMs: AutoLockDelay;
}

export async function readLockConfig(): Promise<LockConfig> {
  const [pin, delayMs] = await Promise.all([hasPin(), getAutoLockDelay()]);
  return { pin, delayMs };
}

/** Current lock settings, refreshed after every change (null while loading). */
export function useLockConfig(): LockConfig | null {
  const [config, setConfig] = useState<LockConfig | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void readLockConfig().then(c => {
        if (alive) setConfig(c);
      });
    load();
    const unsubscribe = subscribeLockChanges(load);
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);
  return config;
}
