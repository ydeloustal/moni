/**
 * What the automatic sync is doing, for the UI: a tiny observable store (no dependency) and the words shown
 * to the user. PURE: no React, no clock, no storage.
 */

/** Problems that automatic retries cannot fix on their own. */
export type SyncErrorKind =
  /** The server no longer accepts the session: sign in again. */
  | 'signed-out'
  /** This device was removed from the account. */
  | 'revoked'
  /** The data comes from a newer version of Moni. */
  | 'update-required'
  /** What the server sent fails the checks (signature, format, rollback): nothing was applied. */
  | 'invalid-data'
  /** The server refused the request (rights, quota). */
  | 'refused'
  /** Anything else (local storage full…). */
  | 'unknown';

export type SyncState =
  /** No account, device not linked, or sync stopped: nothing to show. */
  | { kind: 'idle' }
  | { kind: 'syncing' }
  /** Last successful sync (milliseconds). */
  | { kind: 'synced'; at: number }
  /**
   * Local changes not sent yet. `offline`: the server could not be reached, the changes stay on this device
   * and the next attempt is at `retryAt` (null = at the next occasion: network back, app reopened).
   */
  | { kind: 'pending'; offline: boolean; retryAt: number | null }
  | { kind: 'error'; error: SyncErrorKind };

export const IDLE: SyncState = { kind: 'idle' };

export interface SyncStateStore {
  getSnapshot(): SyncState;
  subscribe(listener: () => void): () => void;
  set(state: SyncState): void;
}

const sameState = (a: SyncState, b: SyncState) => JSON.stringify(a) === JSON.stringify(b);

export function createSyncStateStore(initial: SyncState = IDLE): SyncStateStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (sameState(state, next)) return;
      state = next;
      listeners.forEach(l => l());
    },
  };
}

export type SyncTone = 'good' | 'info' | 'warn' | 'bad';

export interface SyncStateView {
  /** Short label (indicator). */
  label: string;
  /** One sentence for whoever wants to know more (accessibility, Settings). */
  detail: string;
  tone: SyncTone;
}

const ERRORS: Record<SyncErrorKind, string> = {
  'signed-out': 'Reconnecte-toi à ton compte Moni pour reprendre la synchronisation.',
  revoked: 'Cet appareil a été retiré de ton compte Moni. Ton budget reste sur cet appareil.',
  'update-required': 'Mets Moni à jour sur cet appareil pour reprendre la synchronisation.',
  'invalid-data':
    'Les données reçues n’ont pas passé les contrôles de sécurité : rien n’a été modifié.',
  refused: 'Le serveur a refusé la synchronisation. Réessaie plus tard.',
  unknown: 'La synchronisation a échoué. Elle sera retentée à la prochaine occasion.',
};

/** Words for the indicator; null when there is nothing to show (no account). */
export function describeSyncState(state: SyncState): SyncStateView | null {
  switch (state.kind) {
    case 'idle':
      return null;
    case 'syncing':
      return {
        label: 'Synchronisation…',
        detail: 'Envoi et réception des modifications.',
        tone: 'info',
      };
    case 'synced':
      return {
        label: 'À jour',
        detail: 'Toutes les modifications sont synchronisées.',
        tone: 'good',
      };
    case 'pending':
      return state.offline
        ? {
            label: 'Hors ligne : en attente',
            detail:
              'Tes modifications restent sur cet appareil et seront envoyées dès le retour du réseau.',
            tone: 'warn',
          }
        : {
            label: 'En attente',
            detail: 'Tes dernières modifications seront envoyées dans quelques secondes.',
            tone: 'info',
          };
    case 'error':
      return { label: 'Problème de synchronisation', detail: ERRORS[state.error], tone: 'bad' };
  }
}
