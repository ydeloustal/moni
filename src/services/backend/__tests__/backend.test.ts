/**
 * The network door of the accounts: only authSecret ever reaches Supabase's password check, and a request
 * that never answers is dropped after REQUEST_TIMEOUT_MS, then retried by the automatic sync.
 */
import { classifySyncError } from '@/features/account/sync/syncErrors';
import { createSyncEngine } from '@/features/account/sync/syncEngine';
import { createSyncStateStore } from '@/features/account/sync/syncState';
import { passwordIsCorrect } from '../supabase';
import { REQUEST_TIMEOUT_MS, syncTransport } from '../syncTransport';

const mockSignIn = jest.fn();

jest.mock('../config', () => ({
  accountsEnabled: true,
  backendConfig: {
    supabaseUrl: 'https://moni.test',
    publishableKey: 'sb_publishable_test',
    googleWebClientId: '',
    syncServerId: 'moni-sync',
  },
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: (...args: unknown[]) => mockSignIn(...args),
      signOut: async () => ({ error: null }),
      getSession: async () => ({ data: { session: { access_token: 'jwt' } } }),
      startAutoRefresh: jest.fn(),
      stopAutoRefresh: jest.fn(),
    },
  }),
}));

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  jest.useRealTimers();
});

describe('passwordIsCorrect', () => {
  it('sends authSecret only, and refuses anything else before any request', async () => {
    mockSignIn.mockResolvedValue({ error: { code: 'invalid_credentials' } });
    expect(await passwordIsCorrect('a@moni.test', 'Mn1-abc')).toBe(false);
    expect(mockSignIn).toHaveBeenCalledWith({ email: 'a@moni.test', password: 'Mn1-abc' });

    mockSignIn.mockClear();
    await expect(passwordIsCorrect('a@moni.test', 'Fictif-2026')).rejects.toThrow(
      'Only authSecret',
    );
    expect(mockSignIn).not.toHaveBeenCalled();
  });
});

/** A fetch that answers only when told to, or never; it stops when its signal aborts (like the real one). */
function hangingFetch() {
  return jest.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          const error = new Error('Aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  );
}

describe('sync transport', () => {
  it('gives up after the timeout with a passing (transient) error', async () => {
    jest.useFakeTimers();
    global.fetch = hangingFetch() as unknown as typeof fetch;
    const answer = syncTransport({ method: 'GET', path: '/account' });
    const failed = expect(answer).rejects.toMatchObject({ name: 'TimeoutError' });
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await failed;
    const error = await answer.catch((e: unknown) => e);
    expect(classifySyncError(error)).toEqual({ kind: 'transient' });
  });

  it('a timed-out sync is retried later by the engine, and then succeeds', async () => {
    jest.useFakeTimers();
    const fetchMock = hangingFetch();
    fetchMock.mockImplementationOnce(fetchMock.getMockImplementation()!);
    fetchMock.mockImplementationOnce(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;
    const state = createSyncStateStore();
    const engine = createSyncEngine({
      isSignedIn: async () => true,
      sync: () => syncTransport({ method: 'GET', path: '/account' }),
      state,
      options: { retryMinMs: 5_000 },
    });
    engine.start();
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(state.getSnapshot()).toMatchObject({ kind: 'pending', offline: true });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(state.getSnapshot().kind).toBe('synced');
    engine.stop();
  });

  it('a normal answer is unchanged and leaves no timer behind', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      async () => new Response(JSON.stringify({ accountId: null }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await syncTransport({ method: 'GET', path: '/account' })).toEqual({
      status: 200,
      body: { accountId: null },
    });
    expect(jest.getTimerCount()).toBe(0);
  });
});
