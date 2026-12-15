/**
 * Automatic sync for a signed-in, linked device: feeds the sync engine (sync/syncEngine.ts) with the app's
 * events: start, back to the foreground, budget changed, network back (Web), sign-in and sign-out.
 * Mobile has no network events (no extra dependency): network failures are detected by the sync itself
 * and retried with a growing wait. Does nothing in builds without accounts.
 */
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { accountsEnabled } from '@/services/backend/config';
import { supabase } from '@/services/backend/supabase';
import { budgetStore } from '@/services/store/instance';
import { currentStep } from './services/authService';
import { syncNow } from './services/syncService';
import { accountSyncState, attachAccountSyncEngine } from './sync/accountSync';
import { createSyncEngine } from './sync/syncEngine';
import { isAppliedBySync } from './sync/syncOrigin';

const isSignedIn = async () => (await currentStep()).kind === 'signed-in';

/** Web only: the browser's online/offline events. Returns the cleanup. */
function watchBrowserNetwork(setOnline: (online: boolean) => void): () => void {
  const target = globalThis as {
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
    navigator?: { onLine?: boolean };
  };
  if (Platform.OS !== 'web' || typeof target.addEventListener !== 'function')
    return () => undefined;
  const on = () => setOnline(true);
  const off = () => setOnline(false);
  if (target.navigator?.onLine === false) setOnline(false);
  target.addEventListener('online', on);
  target.addEventListener('offline', off);
  return () => {
    target.removeEventListener?.('online', on);
    target.removeEventListener?.('offline', off);
  };
}

/** Sign-in and sign-out: the engine starts over at once (or goes idle). Returns the cleanup. */
function watchAccount(onChange: () => void): () => void {
  try {
    const { data } = supabase().auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'MFA_CHALLENGE_VERIFIED') {
        // Outside Supabase's callback: it holds a lock that the sync's own calls would wait for.
        setTimeout(onChange, 0);
      }
    });
    return () => data.subscription.unsubscribe();
  } catch {
    return () => undefined;
  }
}

export function useAccountAutoSync(ready: boolean) {
  useEffect(() => {
    if (!accountsEnabled || !ready) return;
    const engine = createSyncEngine({ isSignedIn, sync: syncNow, state: accountSyncState });
    attachAccountSyncEngine(engine);
    engine.setForeground(AppState.currentState !== 'background');
    const stopNetwork = watchBrowserNetwork(online => engine.setOnline(online));

    let lastState = budgetStore.getSnapshot().state;
    const unsubscribe = budgetStore.subscribe(() => {
      const { state } = budgetStore.getSnapshot();
      if (state === lastState) return;
      lastState = state;
      // Written by the sync itself (server's changes merged in): nothing new to send.
      if (isAppliedBySync(state)) return;
      engine.notifyChange();
    });
    const appState = AppState.addEventListener('change', s => engine.setForeground(s === 'active'));
    const stopAccount = watchAccount(() => engine.reset());

    engine.start();
    return () => {
      engine.stop();
      attachAccountSyncEngine(null);
      unsubscribe();
      appState.remove();
      stopNetwork();
      stopAccount();
    };
  }, [ready]);
}

export { accountsEnabled };
