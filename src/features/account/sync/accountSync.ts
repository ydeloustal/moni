/**
 * The app's single automatic sync: its observable state (read by SyncIndicator) and the two calls other
 * screens may need. The engine itself is created and fed by useAccountAutoSync (app/_layout.tsx).
 */
import { useSyncExternalStore } from 'react';
import type { SyncEngine } from './syncEngine';
import { createSyncStateStore, type SyncState } from './syncState';

export const accountSyncState = createSyncStateStore();

let engine: SyncEngine | null = null;

/** Used by useAccountAutoSync only. */
export function attachAccountSyncEngine(next: SyncEngine | null): void {
  engine = next;
}

/**
 * Explicit sync (a "Synchroniser" button): runs even after a blocking error or offline. Resolves with the
 * state after the sync; never throws (the error is in the state).
 */
export function requestAccountSync(): Promise<SyncState> {
  return engine ? engine.request('manual') : Promise.resolve(accountSyncState.getSnapshot());
}

/** True while the automatic sync runs (app started, accounts on). */
export function hasAccountSyncEngine(): boolean {
  return engine !== null;
}

/** To call after a sign-in, a sign-out or the linking of this device: syncs again from a clean slate. */
export function restartAccountSync(): void {
  engine?.reset();
}

export function useAccountSyncState(): SyncState {
  return useSyncExternalStore(
    accountSyncState.subscribe,
    accountSyncState.getSnapshot,
    accountSyncState.getSnapshot,
  );
}
