/**
 * Automatic sync engine. PURE of React and of the platform: the adapter (useAccountAutoSync.ts) feeds it
 * the events (app in the foreground, budget changed, network back) and gives it the sync itself.
 *
 * - Triggers: start, back to the foreground, a few seconds after a change (debounce, with a maximum wait
 *   while the user keeps typing), every minute in the foreground, network back (Web).
 * - One sync at a time, at most one more waiting: requests made during a sync share the next one.
 * - Network failures: retried after 5 s, 10 s, 20 s… up to 5 min. The changes stay local meanwhile.
 * - Other failures (revoked, signed out, invalid data): no loop, the error is shown. Blocking ones wait for
 *   an explicit request (`request('manual')`, `reset()`); the others for the next user action.
 * - Signed out or device not linked: nothing is sent, the state stays `idle`.
 */
import { classifySyncError } from './syncErrors';
import { IDLE, type SyncState, type SyncStateStore } from './syncState';

export type SyncTrigger =
  'start' | 'foreground' | 'change' | 'periodic' | 'online' | 'retry' | 'manual';

export interface SyncEngineOptions {
  /** Quiet time after a change before syncing. */
  debounceMs: number;
  /** Longest wait after the first unsent change, even if the user keeps changing things. */
  maxWaitMs: number;
  /** Periodic check for the other devices' changes, in the foreground only. */
  pollMs: number;
  /** First wait after a network failure, doubled at each new failure up to `retryMaxMs`. */
  retryMinMs: number;
  retryMaxMs: number;
}

export const DEFAULT_SYNC_OPTIONS: SyncEngineOptions = {
  debounceMs: 3_000,
  maxWaitMs: 30_000,
  pollMs: 60_000,
  retryMinMs: 5_000,
  retryMaxMs: 5 * 60_000,
};

export interface SyncEngineDeps {
  /** True when a user is fully signed in (checked before every sync, locally when possible). */
  isSignedIn: () => Promise<boolean>;
  /** One sync; null when this device is not linked to the account. */
  sync: () => Promise<unknown>;
  state: SyncStateStore;
  /** Milliseconds; defaults to Date.now. */
  now?: () => number;
  options?: Partial<SyncEngineOptions>;
}

export interface SyncEngine {
  /** Starts the triggers and syncs once. */
  start(): void;
  /** Stops every timer; a sync in progress finishes but its result is ignored. State back to idle. */
  stop(): void;
  /** The local budget changed. */
  notifyChange(): void;
  /** App in the foreground (true) or not: back to the foreground syncs, the periodic check pauses. */
  setForeground(active: boolean): void;
  /** Network state when the platform knows it (Web): back online syncs at once. */
  setOnline(online: boolean): void;
  /** Asks for a sync; resolves with the state after the sync that covers this request. */
  request(trigger: SyncTrigger): Promise<SyncState>;
  /** Sign-in or sign-out: forgets past failures and syncs again (or goes idle when signed out). */
  reset(): void;
}

interface Waiting {
  trigger: SyncTrigger;
  promise: Promise<SyncState>;
  resolve: (state: SyncState) => void;
}

/** Strength of a trigger when several wait for the same next sync. */
const RANK: Record<SyncTrigger, number> = {
  periodic: 0,
  retry: 1,
  change: 2,
  online: 3,
  foreground: 4,
  start: 5,
  manual: 6,
};

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const o: SyncEngineOptions = { ...DEFAULT_SYNC_OPTIONS, ...deps.options };
  const now = deps.now ?? Date.now;
  const store = deps.state;

  let started = false;
  /** Bumped by stop(): the result of a sync started before is ignored. */
  let generation = 0;
  let foreground = true;
  let online = true;
  /** First local change not synced yet (null = none). */
  let unsentSince: number | null = null;
  let changedDuringRun = false;
  let failures = 0;
  /** After a fatal error: 'manual' = only an explicit request syncs; 'user' = no timer-driven sync. */
  let blocked: 'manual' | 'user' | null = null;
  let running: Promise<SyncState> | null = null;
  let waiting: Waiting | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const get = () => store.getSnapshot();

  function clearDebounce() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  function clearRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }
  function startPolling() {
    stopPolling();
    if (started && foreground) pollTimer = setInterval(() => void request('periodic'), o.pollMs);
  }

  function allowed(trigger: SyncTrigger): boolean {
    if (!started) return false;
    if (trigger === 'manual') return true;
    if (blocked === 'manual') return false;
    if (blocked === 'user' && (trigger === 'periodic' || trigger === 'retry')) return false;
    // Known offline (Web): wait for the network to come back.
    if (!online) return trigger === 'online';
    // A retry is planned after a network failure: changes and checks wait for it.
    if (retryTimer && (trigger === 'periodic' || trigger === 'change')) return false;
    if (trigger === 'periodic' && !foreground) return false;
    return true;
  }

  function scheduleDebounce() {
    clearDebounce();
    if (!allowed('change')) return;
    const since = unsentSince ?? now();
    const wait = Math.max(0, Math.min(o.debounceMs, since + o.maxWaitMs - now()));
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void request('change');
    }, wait);
  }

  function scheduleRetry() {
    clearRetry();
    failures += 1;
    const delay = Math.min(o.retryMaxMs, o.retryMinMs * 2 ** (failures - 1));
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void request('retry');
    }, delay);
    return delay;
  }

  /** `quiet`: a periodic check while up to date does not flash "syncing" every minute. */
  async function run(gen: number, quiet: boolean): Promise<SyncState> {
    changedDuringRun = false;
    const stale = () => gen !== generation;
    try {
      if (!(await deps.isSignedIn())) {
        if (!stale()) {
          failures = 0;
          blocked = null;
          store.set(IDLE);
        }
        return get();
      }
      if (stale()) return get();
      if (!quiet) store.set({ kind: 'syncing' });
      const outcome = await deps.sync();
      if (stale()) return get();
      failures = 0;
      blocked = null;
      if (outcome === null) {
        store.set(IDLE); // device not linked: nothing to sync
        return get();
      }
      if (changedDuringRun) {
        // Changed while syncing: those changes are not on the server yet.
        unsentSince = now();
        store.set({ kind: 'pending', offline: false, retryAt: null });
        scheduleDebounce();
      } else {
        unsentSince = null;
        store.set({ kind: 'synced', at: now() });
      }
    } catch (error) {
      if (stale()) return get();
      const failure = classifySyncError(error);
      if (failure.kind === 'transient') {
        const delay = scheduleRetry();
        store.set({ kind: 'pending', offline: true, retryAt: now() + delay });
      } else if (failure.kind === 'not-linked') {
        store.set(IDLE);
      } else if (failure.error === 'signed-out' && !(await deps.isSignedIn().catch(() => true))) {
        if (!stale()) store.set(IDLE); // signed out meanwhile: not a problem, just no account
      } else if (!stale()) {
        blocked = failure.blocking ? 'manual' : 'user';
        store.set({ kind: 'error', error: failure.error });
      }
    }
    return get();
  }

  function launch(trigger: SyncTrigger): Promise<SyncState> {
    clearDebounce();
    clearRetry();
    const gen = generation;
    const quiet = trigger === 'periodic' && get().kind === 'synced';
    const current = run(gen, quiet).finally(() => {
      running = null;
      const next = waiting;
      waiting = null;
      if (!next) return;
      if (allowed(next.trigger)) void launch(next.trigger).then(next.resolve);
      else next.resolve(get());
    });
    running = current;
    return current;
  }

  function request(trigger: SyncTrigger): Promise<SyncState> {
    if (!allowed(trigger)) return Promise.resolve(get());
    if (!running) return launch(trigger);
    if (waiting) {
      if (RANK[trigger] > RANK[waiting.trigger]) waiting.trigger = trigger;
      return waiting.promise;
    }
    let resolve: (state: SyncState) => void = () => undefined;
    const promise = new Promise<SyncState>(r => {
      resolve = r;
    });
    waiting = { trigger, promise, resolve };
    return promise;
  }

  return {
    start() {
      if (started) return;
      started = true;
      startPolling();
      void request('start');
    },

    stop() {
      if (!started) return;
      started = false;
      generation += 1;
      clearDebounce();
      clearRetry();
      stopPolling();
      waiting?.resolve(IDLE);
      waiting = null;
      failures = 0;
      blocked = null;
      store.set(IDLE);
    },

    notifyChange() {
      if (!started) return;
      unsentSince ??= now();
      if (running) {
        changedDuringRun = true;
        return;
      }
      if (get().kind === 'synced') store.set({ kind: 'pending', offline: false, retryAt: null });
      scheduleDebounce();
    },

    setForeground(active) {
      if (active === foreground) return;
      foreground = active;
      if (!started) return;
      if (active) {
        startPolling();
        void request('foreground');
      } else {
        stopPolling();
      }
    },

    setOnline(value) {
      if (value === online) return;
      online = value;
      if (!started) return;
      if (value) {
        failures = 0;
        clearRetry();
        void request('online');
      } else {
        clearDebounce();
        clearRetry();
        const kind = get().kind;
        if (kind !== 'idle' && kind !== 'error') {
          store.set({ kind: 'pending', offline: true, retryAt: null });
        }
      }
    },

    request,

    reset() {
      if (!started) return;
      failures = 0;
      blocked = null;
      clearRetry();
      void request('start');
    },
  };
}
