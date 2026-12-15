/**
 * Supabase Auth with the real client: a token refresh that never answers is dropped by the deadline of
 * fetchWithTimeout, syncNow fails with a passing error (not a sign-out), and the automatic sync tries again
 * and succeeds once the server answers. Only `fetch`, the keychain and the sync client are fakes.
 */
import { state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { classifySyncError } from '../sync/syncErrors';
import { createSyncEngine } from '../sync/syncEngine';
import { createSyncStateStore } from '../sync/syncState';
import { syncNow } from '../services/syncService';

const mockClient = { sync: jest.fn() };
const linked = { accountId: new Uint8Array(16).fill(0xab) };
const mockStore = {
  loadDevice: jest.fn(async () => linked),
  owner: jest.fn(async () => 'alice'),
  claim: jest.fn(async () => undefined),
  budgetOwner: jest.fn(async () => 'alice'),
  adoptBase: jest.fn(async () => null),
};
let mockBudget: BudgetState | null = null;

jest.mock('@/services/backend/config', () => ({
  accountsEnabled: true,
  backendConfig: {
    supabaseUrl: 'https://moni.test',
    publishableKey: 'sb_publishable_test',
    googleWebClientId: '',
    syncServerId: 'moni-sync',
  },
}));
/** The keychain holds an expired session: the next getSession refreshes it. */
jest.mock('@/services/backend/secureSessionStorage', () => {
  const values = new Map<string, string>();
  const expired = {
    access_token: 'old-jwt',
    refresh_token: 'refresh-1',
    token_type: 'bearer',
    expires_in: 900,
    expires_at: Math.floor(Date.UTC(2026, 11, 15, 8) / 1000),
    user: {
      id: 'alice',
      aud: 'authenticated',
      email: 'a@moni.test',
      app_metadata: { providers: ['email'] },
      user_metadata: {},
      created_at: '2026-12-01T00:00:00Z',
    },
  };
  return {
    secureSessionStorage: {
      getItem: async (key: string) =>
        values.get(key) ?? (key.endsWith('-auth-token') ? JSON.stringify(expired) : null),
      setItem: async (key: string, value: string) => void values.set(key, value),
      removeItem: async (key: string) => void values.delete(key),
    },
  };
});
jest.mock('@/features/sync/services/syncClient', () => ({
  ...jest.requireActual('@/features/sync/services/syncClient'),
  createSyncClient: () => mockClient,
}));
jest.mock('@/services/store/instance', () => ({
  budgetStore: {
    getSnapshot: () => ({ state: mockBudget }),
    flush: async () => undefined,
    replaceAll: async (next: BudgetState) => {
      mockBudget = next;
    },
  },
  repository: {},
}));
jest.mock('../services/deviceSyncStore', () => ({
  deviceSyncStore: () =>
    new Proxy(
      {},
      {
        get:
          (_, name: string) =>
          (...args: unknown[]) =>
            (mockStore as Record<string, (...a: unknown[]) => unknown>)[name](...args),
      },
    ),
}));

const fresh = () => ({
  access_token: 'new-jwt',
  refresh_token: 'refresh-2',
  token_type: 'bearer',
  expires_in: 900,
  expires_at: Math.floor(Date.now() / 1000) + 900,
  user: {
    id: 'alice',
    aud: 'authenticated',
    email: 'a@moni.test',
    app_metadata: { providers: ['email'] },
    user_metadata: {},
    created_at: '2026-12-01T00:00:00Z',
  },
});

/** Auth server: silent while `silent` is true (the request only ends when aborted), then answers. */
const server = { silent: true, refreshes: 0 };
function fakeFetch(url: string, init: RequestInit = {}) {
  if (!String(url).includes('/token')) return Promise.reject(new Error(`unexpected ${url}`));
  server.refreshes += 1;
  if (!server.silent) {
    return Promise.resolve(
      new Response(JSON.stringify(fresh()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }
  return new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort', () => {
      const error = new Error('Aborted');
      error.name = 'AbortError';
      reject(error);
    });
  });
}

const realFetch = global.fetch;
beforeEach(() => {
  // Supabase Auth logs each failed refresh: expected here.
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 15, 9) });
  global.fetch = jest.fn(fakeFetch) as unknown as typeof fetch;
  mockBudget = state({ txs: [tx({ id: 'a', amount: 100, date: '2026-12-01' })] });
  mockClient.sync.mockResolvedValue({
    state: mockBudget,
    conflicts: [],
    downloaded: false,
    uploaded: false,
    version: 1,
  });
});
afterEach(() => {
  global.fetch = realFetch;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('a token refresh that never answers: passing failure, then a new attempt that succeeds', async () => {
  const errors: unknown[] = [];
  const first = syncNow().catch(error => {
    errors.push(error);
    return 'failed' as const;
  });
  // Each refresh attempt is dropped after 25 s (Supabase Auth retries once within its own budget).
  for (let i = 0; i < 20 && errors.length === 0; i++) await jest.advanceTimersByTimeAsync(25_000);
  expect(await first).toBe('failed');
  expect(server.refreshes).toBeGreaterThan(0);
  const error = errors[0] as Error;
  expect(error.message).toMatch(/timed out/i);
  // Not a sign-out: the automatic sync retries later.
  expect(classifySyncError(error)).toEqual({ kind: 'transient' });
  expect(mockClient.sync).not.toHaveBeenCalled();

  // The automatic sync: first attempt fails the same way, the retry succeeds once the server answers.
  const syncState = createSyncStateStore();
  const engine = createSyncEngine({
    isSignedIn: async () => true,
    sync: syncNow,
    state: syncState,
    options: { retryMinMs: 5_000 },
  });
  engine.start();
  for (let i = 0; i < 20 && syncState.getSnapshot().kind !== 'pending'; i++) {
    await jest.advanceTimersByTimeAsync(25_000);
  }
  expect(syncState.getSnapshot()).toMatchObject({ kind: 'pending', offline: true });
  server.silent = false;
  // The attempt in flight still ends by its deadline; the next retry gets an answer.
  for (let i = 0; i < 40 && syncState.getSnapshot().kind !== 'synced'; i++) {
    await jest.advanceTimersByTimeAsync(5_000);
  }
  expect(syncState.getSnapshot().kind).toBe('synced');
  expect(mockClient.sync).toHaveBeenCalledTimes(1);
  engine.stop();
});
