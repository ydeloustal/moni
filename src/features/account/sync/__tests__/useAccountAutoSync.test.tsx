/**
 * The app wiring of the automatic sync: start, budget changes, foreground, Web network events and sign-out
 * reach the engine; nothing runs before the budget is loaded; everything stops at unmount.
 */
import { renderHook } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { currentStep } from '../../services/authService';
import { syncNow } from '../../services/syncService';
import { useAccountAutoSync } from '../../useAccountAutoSync';
import { accountSyncState, requestAccountSync } from '../accountSync';
import { markAppliedBySync } from '../syncOrigin';

jest.mock('@/services/backend/config', () => ({ accountsEnabled: true, backendConfig: {} }));
const authListeners: ((event: string) => void)[] = [];
jest.mock('@/services/backend/supabase', () => ({
  supabase: () => ({
    auth: {
      onAuthStateChange: (listener: (event: string) => void) => {
        authListeners.push(listener);
        return { data: { subscription: { unsubscribe: () => authListeners.pop() } } };
      },
    },
  }),
}));
jest.mock('../../services/authService', () => ({ currentStep: jest.fn() }));
jest.mock('../../services/syncService', () => ({ syncNow: jest.fn() }));
jest.mock('@/services/store/instance', () => {
  const listeners = new Set<() => void>();
  let snapshot = { state: { n: 0 } };
  return {
    budgetStore: {
      getSnapshot: () => snapshot,
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      change: () => {
        snapshot = { state: { n: snapshot.state.n + 1 } };
        listeners.forEach(l => l());
      },
      /** What the sync's replaceAll does: the state becomes `next` and the listeners are told. */
      replace: (next: { n: number }) => {
        snapshot = { state: next };
        listeners.forEach(l => l());
      },
    },
  };
});
const { budgetStore } = jest.requireMock<{
  budgetStore: { change: () => void; replace: (next: { n: number }) => void };
}>('@/services/store/instance');

const step = currentStep as jest.Mock;
const sync = syncNow as jest.Mock;
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

let appStateListener: ((state: string) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers();
  step.mockResolvedValue({ kind: 'signed-in', email: 'a@moni.test', userId: 'u' });
  sync.mockReset().mockResolvedValue({ conflicts: 0, downloaded: false, uploaded: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListener = listener as (state: string) => void;
    return { remove: () => (appStateListener = null) } as ReturnType<
      typeof AppState.addEventListener
    >;
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('useAccountAutoSync', () => {
  it('waits for the budget, then syncs at start, after changes and back in the foreground', async () => {
    const { rerender, unmount } = await renderHook(
      ({ ready }: { ready: boolean }) => useAccountAutoSync(ready),
      {
        initialProps: { ready: false },
      },
    );
    await advance(10_000);
    expect(sync).not.toHaveBeenCalled();

    await rerender({ ready: true });
    await advance(0);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(accountSyncState.getSnapshot().kind).toBe('synced');

    budgetStore.change();
    expect(accountSyncState.getSnapshot().kind).toBe('pending');
    await advance(3_000);
    expect(sync).toHaveBeenCalledTimes(2);

    appStateListener?.('background');
    appStateListener?.('active');
    await advance(0);
    expect(sync).toHaveBeenCalledTimes(3);

    // An explicit sync from a screen goes through the same engine.
    expect((await requestAccountSync()).kind).toBe('synced');
    expect(sync).toHaveBeenCalledTimes(4);

    await unmount();
    expect(accountSyncState.getSnapshot().kind).toBe('idle');
    budgetStore.change();
    await advance(10 * 60_000);
    expect(sync).toHaveBeenCalledTimes(4);
  });

  it('a budget written by the sync itself (download) does not start another sync', async () => {
    sync.mockImplementation(async () => {
      // Like syncNow after a download: the merged budget is marked, then replaces the local one.
      const next = { n: 100 };
      markAppliedBySync(next);
      budgetStore.replace(next);
      return { conflicts: 0, downloaded: true, uploaded: false };
    });
    const { unmount } = await renderHook(() => useAccountAutoSync(true));
    await advance(0);
    expect(accountSyncState.getSnapshot().kind).toBe('synced');
    // Until the periodic check (60 s): that single sync, no "pending" left by its own write.
    await advance(59_000);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(accountSyncState.getSnapshot().kind).toBe('synced');
    // A real change made by the user still syncs.
    sync.mockResolvedValue({ conflicts: 0, downloaded: false, uploaded: true });
    const calls = sync.mock.calls.length;
    budgetStore.change();
    await advance(3_000);
    expect(sync).toHaveBeenCalledTimes(calls + 1);
    await unmount();
  });

  it('goes idle at sign-out without sending anything', async () => {
    const { unmount } = await renderHook(() => useAccountAutoSync(true));
    await advance(0);
    expect(accountSyncState.getSnapshot().kind).toBe('synced');
    step.mockResolvedValue({ kind: 'signed-out' });
    authListeners.forEach(l => l('SIGNED_OUT'));
    await advance(10);
    expect(accountSyncState.getSnapshot().kind).toBe('idle');
    budgetStore.change();
    await advance(5 * 60_000);
    expect(sync).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it('follows the browser network events on the Web', async () => {
    const os = Platform.OS;
    Platform.OS = 'web';
    const events: Record<string, () => void> = {};
    const target = globalThis as unknown as Record<string, unknown>;
    const saved = { add: target.addEventListener, remove: target.removeEventListener };
    target.addEventListener = (type: string, listener: () => void) => (events[type] = listener);
    target.removeEventListener = (type: string) => delete events[type];
    try {
      const { unmount } = await renderHook(() => useAccountAutoSync(true));
      await advance(0);
      events.offline();
      expect(accountSyncState.getSnapshot()).toMatchObject({ kind: 'pending', offline: true });
      budgetStore.change();
      await advance(10 * 60_000);
      expect(sync).toHaveBeenCalledTimes(1);
      events.online();
      await advance(0);
      expect(sync).toHaveBeenCalledTimes(2);
      await unmount();
      expect(events).toEqual({});
    } finally {
      Platform.OS = os;
      target.addEventListener = saved.add;
      target.removeEventListener = saved.remove;
    }
  });
});
