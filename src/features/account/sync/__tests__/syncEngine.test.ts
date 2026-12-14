/**
 * Automatic sync engine, with simulated timers and a fake sync: triggers, debounce, one sync at a time,
 * retries after network failures, no loop after a definitive failure, nothing sent when signed out.
 */
import { createSyncEngine, type SyncEngineOptions } from '../syncEngine';
import { createSyncStateStore, type SyncState } from '../syncState';

const OUTCOME = { conflicts: 0, downloaded: false, uploaded: true };
const offline = () => new TypeError('Network request failed');
class SyncClientError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SyncClientError';
  }
}

function setup(options: Partial<SyncEngineOptions> = {}) {
  const state = createSyncStateStore();
  const seen: SyncState['kind'][] = [];
  state.subscribe(() => seen.push(state.getSnapshot().kind));
  const auth = { signedIn: true };
  let running = 0;
  let maxRunning = 0;
  const results: (() => Promise<unknown>)[] = [];
  const sync = jest.fn(async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    try {
      await new Promise(resolve => setTimeout(resolve, 100)); // network round trip
      const next = results.shift();
      return next ? await next() : OUTCOME;
    } finally {
      running -= 1;
    }
  });
  const isSignedIn = jest.fn(async () => auth.signedIn);
  const engine = createSyncEngine({ isSignedIn, sync, state, options });
  return {
    engine,
    state,
    seen,
    sync,
    isSignedIn,
    auth,
    maxRunning: () => maxRunning,
    /** Queues the results of the next syncs (default: success). */
    next: (...list: (() => Promise<unknown>)[]) => results.push(...list),
  };
}

const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 14, 9) });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('sync engine: triggers', () => {
  it('syncs at start and shows "synced"', async () => {
    const t = setup();
    t.engine.start();
    await advance(0);
    expect(t.state.getSnapshot().kind).toBe('syncing');
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(1);
    expect(t.state.getSnapshot()).toEqual({ kind: 'synced', at: Date.now() });
    t.engine.stop();
  });

  it('waits a few quiet seconds after changes, then syncs once (debounce)', async () => {
    const t = setup();
    t.engine.start();
    await advance(100);
    t.sync.mockClear();

    t.engine.notifyChange();
    expect(t.state.getSnapshot()).toEqual({ kind: 'pending', offline: false, retryAt: null });
    await advance(2_000);
    t.engine.notifyChange();
    await advance(2_000);
    t.engine.notifyChange();
    await advance(2_900);
    expect(t.sync).not.toHaveBeenCalled();
    await advance(200);
    expect(t.sync).toHaveBeenCalledTimes(1);
    await advance(100);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });

  it('does not wait forever while the user keeps changing things (maximum wait)', async () => {
    const t = setup();
    t.engine.start();
    await advance(100);
    t.sync.mockClear();
    for (let i = 0; i < 40; i++) {
      t.engine.notifyChange();
      await advance(1_000);
    }
    // 40 s of changes every second: synced at 30 s, then again 30 s after the next change at most.
    expect(t.sync).toHaveBeenCalledTimes(1);
    t.engine.stop();
  });

  it('checks every minute in the foreground only, and syncs when the app comes back', async () => {
    const t = setup();
    t.engine.start();
    await advance(100);
    t.sync.mockClear();
    await advance(60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);
    await advance(60_000);
    expect(t.sync).toHaveBeenCalledTimes(2);

    t.engine.setForeground(false);
    await advance(10 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(2);

    t.engine.setForeground(true);
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(3);
    t.engine.stop();
  });

  it('does not flash "syncing" for a periodic check while up to date', async () => {
    const t = setup();
    t.engine.start();
    await advance(100);
    t.seen.length = 0;
    await advance(60_100);
    expect(t.sync).toHaveBeenCalledTimes(2);
    expect(t.seen).not.toContain('syncing');
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });
});

describe('sync engine: one sync at a time', () => {
  it('never runs two syncs together and groups the requests made meanwhile into one', async () => {
    const t = setup();
    t.engine.start();
    await advance(10);
    const results = [
      t.engine.request('manual'),
      t.engine.request('foreground'),
      t.engine.request('manual'),
    ];
    await advance(500);
    const states = await Promise.all(results);
    expect(t.sync).toHaveBeenCalledTimes(2); // the start, then one for all three requests
    expect(t.maxRunning()).toBe(1);
    expect(states.every(s => s.kind === 'synced')).toBe(true);
    t.engine.stop();
  });

  it('syncs again after a change made during a sync', async () => {
    const t = setup();
    t.engine.start();
    await advance(50);
    t.engine.notifyChange(); // while the first sync is on the network
    await advance(50);
    expect(t.state.getSnapshot()).toEqual({ kind: 'pending', offline: false, retryAt: null });
    await advance(3_000);
    expect(t.sync).toHaveBeenCalledTimes(2);
    await advance(100);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });
});

describe('sync engine: network failures', () => {
  it('keeps the changes pending and retries with a growing, capped wait', async () => {
    const t = setup();
    const fail = () => Promise.reject(offline());
    t.next(...Array.from({ length: 9 }, () => fail));
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot()).toEqual({
      kind: 'pending',
      offline: true,
      retryAt: Date.now() + 5_000,
    });

    // Attempts after 5, 10, 20, 40, 80, 160, 300, 300 s (each takes 100 ms).
    const waits = [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000];
    for (const [i, wait] of waits.entries()) {
      await advance(wait - 1);
      expect(t.sync).toHaveBeenCalledTimes(i + 1);
      await advance(101);
      expect(t.sync).toHaveBeenCalledTimes(i + 2);
    }
    // The 9 failures are used: the next attempt (after 300 s again) succeeds.
    await advance(300_100);
    expect(t.state.getSnapshot().kind).toBe('synced');

    // Success resets the wait: a new failure is retried after 5 s again.
    t.next(fail);
    t.engine.notifyChange();
    await advance(3_100);
    expect(t.state.getSnapshot()).toMatchObject({ kind: 'pending', offline: true });
    const calls = t.sync.mock.calls.length;
    await advance(5_100);
    expect(t.sync).toHaveBeenCalledTimes(calls + 1);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });

  it('does not let changes or periodic checks bypass the wait', async () => {
    const t = setup();
    t.next(() => Promise.reject(offline()));
    t.engine.start();
    await advance(100);
    for (let i = 0; i < 4; i++) {
      t.engine.notifyChange();
      await advance(1_000);
    }
    expect(t.sync).toHaveBeenCalledTimes(1); // the changes did not bypass the wait
    await advance(1_100);
    expect(t.sync).toHaveBeenCalledTimes(2); // the retry at 5 s, which succeeds
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });

  it('coming back to the foreground retries at once', async () => {
    const t = setup();
    t.next(
      () => Promise.reject(offline()),
      () => Promise.reject(offline()),
    );
    t.engine.start();
    await advance(5_200); // start fails, retry at 5 s fails: next retry in 10 s
    expect(t.sync).toHaveBeenCalledTimes(2);
    t.engine.setForeground(false);
    t.engine.setForeground(true);
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(3);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });

  it('waits for the network to come back (Web events), then syncs at once', async () => {
    const t = setup();
    t.engine.start();
    await advance(100);
    t.engine.setOnline(false);
    expect(t.state.getSnapshot()).toEqual({ kind: 'pending', offline: true, retryAt: null });
    t.engine.notifyChange();
    await advance(10 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);
    t.engine.setOnline(true);
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(2);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });
});

describe('sync engine: definitive failures', () => {
  it('does not loop after a revocation, and syncs again on explicit request only', async () => {
    const t = setup();
    t.next(() => Promise.reject(new SyncClientError('revoked')));
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot()).toEqual({ kind: 'error', error: 'revoked' });

    t.engine.notifyChange();
    t.engine.setForeground(false);
    t.engine.setForeground(true);
    await advance(60 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);
    expect(t.state.getSnapshot()).toEqual({ kind: 'error', error: 'revoked' });

    const after = t.engine.request('manual');
    await advance(100);
    expect((await after).kind).toBe('synced');
    expect(t.sync).toHaveBeenCalledTimes(2);
    t.engine.stop();
  });

  it('after another failure, waits for the next user action instead of a timer', async () => {
    const t = setup();
    t.next(() => Promise.reject(new Error('disk full')));
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot()).toEqual({ kind: 'error', error: 'unknown' });
    await advance(30 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);

    t.engine.setForeground(false);
    t.engine.setForeground(true);
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(2);
    expect(t.state.getSnapshot().kind).toBe('synced');
    t.engine.stop();
  });

  it('a server that refuses the session while still signed in shows "signed-out"', async () => {
    const t = setup();
    const refused = Object.assign(new Error('Sync server answered 401'), {
      name: 'SyncApiError',
      status: 401,
    });
    t.next(() => Promise.reject(refused));
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot()).toEqual({ kind: 'error', error: 'signed-out' });
    t.engine.stop();
  });
});

describe('sync engine: account', () => {
  it('sends nothing while signed out, and starts over at sign-in', async () => {
    const t = setup();
    t.auth.signedIn = false;
    t.engine.start();
    t.engine.notifyChange();
    await advance(5 * 60_000);
    expect(t.sync).not.toHaveBeenCalled();
    expect(t.state.getSnapshot().kind).toBe('idle');

    t.auth.signedIn = true;
    t.engine.reset();
    await advance(100);
    expect(t.sync).toHaveBeenCalledTimes(1);
    expect(t.state.getSnapshot().kind).toBe('synced');

    // Sign-out: back to idle, nothing sent anymore.
    t.auth.signedIn = false;
    t.engine.reset();
    await advance(10);
    expect(t.state.getSnapshot().kind).toBe('idle');
    t.engine.notifyChange();
    await advance(5 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);
    t.engine.stop();
  });

  it('stays idle when this device is not linked', async () => {
    const t = setup();
    t.next(async () => null);
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot().kind).toBe('idle');
    t.engine.stop();
  });

  it('a sign-out during a sync ends idle, not in error', async () => {
    const t = setup();
    t.next(async () => {
      t.auth.signedIn = false;
      throw Object.assign(new Error('401'), { name: 'SyncApiError', status: 401 });
    });
    t.engine.start();
    await advance(100);
    expect(t.state.getSnapshot().kind).toBe('idle');
    t.engine.stop();
  });

  it('stops cleanly: no more syncs, the result of the sync in progress is ignored', async () => {
    const t = setup();
    t.engine.start();
    await advance(50);
    t.engine.stop();
    expect(t.state.getSnapshot().kind).toBe('idle');
    await advance(100);
    expect(t.state.getSnapshot().kind).toBe('idle');
    t.engine.notifyChange();
    t.engine.setForeground(false);
    t.engine.setForeground(true);
    t.engine.setOnline(false);
    t.engine.setOnline(true);
    await advance(10 * 60_000);
    expect(t.sync).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
