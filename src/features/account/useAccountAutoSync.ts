/**
 * Automatic sync for a linked device: when the app comes back to the foreground, and a few seconds after
 * the budget changes. Silent: failures (offline, signed out) are retried at the next occasion; the
 * account screen shows errors when the user syncs by hand. Does nothing in builds without accounts.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { accountsEnabled } from '@/services/backend/config';
import { budgetStore } from '@/services/store/instance';
import { currentStep } from './services/authService';
import { syncNow } from './services/syncService';

const AFTER_CHANGE_MS = 5000;

async function syncIfSignedIn() {
  try {
    if ((await currentStep()).kind === 'signed-in') await syncNow();
  } catch {
    // Retried at the next change or foreground.
  }
}

export function useAccountAutoSync(ready: boolean) {
  useEffect(() => {
    if (!accountsEnabled || !ready) return;
    void syncIfSignedIn();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastState = budgetStore.getSnapshot().state;
    const unsubscribe = budgetStore.subscribe(() => {
      const { state } = budgetStore.getSnapshot();
      if (state === lastState) return;
      lastState = state;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void syncIfSignedIn(), AFTER_CHANGE_MS);
    });
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') void syncIfSignedIn();
    });
    return () => {
      unsubscribe();
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [ready]);
}

export { accountsEnabled };
