/**
 * « Remplacer » with the real storage (SQLite in memory) and the real budget store: each replaced budget is
 * kept in its own copy, apart from the snapshots, and survives syncs, loads and checkpoints; what is typed
 * between the replacement and the first sync is merged with the account's budget (base kept across a
 * restart); restoring a copy on a linked device adds it to the account's budget without removing anything.
 * Only the network (Supabase, sync client) and the keychain are fakes.
 */
import { addTx } from '@/features/budget/domain/actions';
import type { LinkedDevice } from '@/features/sync/services/syncStore';
import { listSafetyCopies, loadBudget, saveSnapshot } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import { state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { passwordSession } from '../services/passwordSession';
import { deviceSyncStore } from '../services/deviceSyncStore';
import { restoreSafetyCopy } from '../services/safetyCopies';
import { setUpSync, signOutAndForget, syncNow } from '../services/syncService';
import { isAppliedBySync } from '../sync/syncOrigin';

const TODAY = '2026-12-15';

jest.mock('@/services/secure/secureStorage', () => {
  const values = new Map<string, string>();
  return {
    secureStorage: {
      get: async (k: string) => values.get(k) ?? null,
      set: async (k: string, v: string) => void values.set(k, v),
      remove: async (k: string) => void values.delete(k),
    },
  };
});
jest.mock('@/services/store/instance', () => {
  const { createSqliteRepository } = jest.requireActual(
    '@/services/storage/sqlite/sqliteRepository',
  );
  const { nodeSqlite } = jest.requireActual('@/services/storage/__tests__/nodeSqlite');
  const { createBudgetStore } = jest.requireActual('@/services/store/budgetStore');
  const db = nodeSqlite();
  const repo = createSqliteRepository(async () => db);
  return { repository: repo, budgetStore: createBudgetStore(repo) };
});
jest.mock('@/services/backend/config', () => ({
  accountsEnabled: true,
  backendConfig: {
    supabaseUrl: 'x',
    publishableKey: 'k',
    googleWebClientId: '',
    syncServerId: 's',
  },
}));
/** The signed-in Moni user (changes between the two replacements). */
const mockUser = { id: 'alice', email: 'a@moni.test' };
jest.mock('@/services/backend/supabase', () => ({
  supabase: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { ...mockUser, app_metadata: { providers: ['email'] } },
          },
        },
        error: null,
      }),
    },
  }),
}));
jest.mock('@/services/backend/syncTransport', () => ({
  // The account already exists on the server (another device).
  syncTransport: async () => ({ status: 200, body: { accountId: 'ab'.repeat(16) } }),
  deleteAccountOnServer: jest.fn(),
}));
jest.mock('../services/authService', () => ({ signOut: jest.fn(), confirmPassword: jest.fn() }));

const mockClient = {
  joinWithPassword: jest.fn(),
  sync: jest.fn(),
  leave: jest.fn(async () => undefined),
};
let mockClientStore: { saveDevice: (device: LinkedDevice) => Promise<void> } | null = null;
jest.mock('@/features/sync/services/syncClient', () => ({
  ...jest.requireActual('@/features/sync/services/syncClient'),
  createSyncClient: (options: { store: typeof mockClientStore }) => {
    mockClientStore = options.store;
    return mockClient;
  },
}));

const bytes = (length: number, fill: number) => new Uint8Array(length).fill(fill);
const linkedDevice: LinkedDevice = {
  accountId: bytes(16, 0xab),
  record: {
    deviceId: bytes(16, 2),
    signPublic: bytes(32, 3),
    kemPublic: bytes(32, 4),
    maxFormat: 1,
  },
  secrets: { deviceId: bytes(16, 2), signSecret: bytes(32, 5), kemSecret: bytes(32, 6) },
  log: [bytes(8, 10)],
  dataKeys: { 1: bytes(32, 7) },
  synced: null,
};

/** The user types an operation (through the real store, saved by the real repository). */
function type(id: string) {
  budgetStore.commit(s =>
    addTx(
      s,
      { kind: 'exp', name: id, amount: 500, categoryId: 'alimentation', date: TODAY, note: '' },
      TODAY,
      id,
    ),
  );
}

const ids = (s: BudgetState | null) => (s?.txs ?? []).map(t => t.id).sort();

const keys = { authSecret: 'Mn1-x', wrapKey: new Uint8Array(32).fill(1) } as never;
const remote = state({ txs: [tx({ id: 'account-1', amount: 900, date: '2026-12-10' })] });

/** The join done by the sync client: the device is saved (through the store the client was given). */
function joinsAndTypes(typed: string) {
  mockClient.joinWithPassword.mockImplementation(async () => {
    type(typed);
    await mockClientStore?.saveDevice(linkedDevice);
    return 'joined';
  });
}

it('« Remplacer » twice: one copy each, typing kept, base survives a restart, additive restore', async () => {
  await budgetStore.init(TODAY);
  type('old-1');
  type('old-2');
  await budgetStore.flush();
  const firstReplaced = budgetStore.getSnapshot().state as BudgetState;
  passwordSession.remember('a@moni.test', keys);

  // Budget made without an account, account already on the server: the user is asked.
  expect(await setUpSync()).toEqual({
    kind: 'needs-choice',
    reason: 'unknown-owner',
    accountExists: true,
  });

  let answer: (value: unknown) => void = () => undefined;
  joinsAndTypes('typed-during-join');
  mockClient.sync.mockImplementation(
    () =>
      new Promise(resolve => {
        answer = resolve;
      }),
  );

  expect(await setUpSync('replace')).toEqual({ kind: 'ready' });
  // F-d: the base of the merge is in the device's sync state: a restart (new store) still finds it.
  const base = await deviceSyncStore(repository).adoptBase();
  expect(base?.txs).toEqual([]);
  // The first sync (started by the set-up) is in flight; the user keeps typing.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mockClient.sync).toHaveBeenCalledTimes(1);
  expect(mockClient.sync).toHaveBeenCalledWith(null, expect.any(String));
  type('typed-during-sync');
  answer({ state: remote, conflicts: [], downloaded: true, uploaded: false, version: 3 });
  await syncNow(); // shares the run in flight
  await budgetStore.flush();

  // N2: the account's budget plus everything typed since the replacement, nothing of the old budget.
  const after = budgetStore.getSnapshot().state;
  expect(ids(after)).toEqual(['account-1', 'typed-during-join', 'typed-during-sync']);
  expect(mockClient.sync).toHaveBeenCalledTimes(1);
  expect(isAppliedBySync(after)).toBe(false);
  expect(await deviceSyncStore(repository).adoptBase()).toBeNull();

  // Three loads, a checkpoint and more snapshots do not touch the copy.
  for (let i = 0; i < 3; i++) expect((await loadBudget(repository, TODAY)).kind).toBe('ok');
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
  await budgetStore.checkpoint();
  clock.mockRestore();
  for (let i = 0; i < 3; i++) await saveSnapshot(repository, after as BudgetState);
  expect((await repository.readSnapshots()).some(json => json.includes('"old-1"'))).toBe(false);

  // M-b: restoring on this linked device ADDS the copy: the account's operations stay.
  const [copy] = await listSafetyCopies(repository, TODAY);
  expect(copy.state).toEqual(firstReplaced);
  expect(await restoreSafetyCopy(copy.state)).toBe('added');
  const restored = budgetStore.getSnapshot().state;
  expect(ids(restored)).toEqual([
    'account-1',
    'old-1',
    'old-2',
    'typed-during-join',
    'typed-during-sync',
  ]);
  // ...and the next sync sends all of it (nothing removed from the account).
  mockClient.sync.mockImplementation(async (local: BudgetState) => ({
    state: local,
    conflicts: [],
    downloaded: false,
    uploaded: true,
    version: 4,
  }));
  await syncNow();
  expect(ids(mockClient.sync.mock.lastCall?.[0] as BudgetState)).toEqual(ids(restored));
  expect(ids(budgetStore.getSnapshot().state)).toEqual(ids(restored));

  // M-a: alice signs out, bob signs in on the same device and replaces alice's budget: a second copy.
  await signOutAndForget();
  const secondReplaced = budgetStore.getSnapshot().state as BudgetState;
  mockUser.id = 'bob';
  mockUser.email = 'b@moni.test';
  passwordSession.remember('b@moni.test', keys);
  expect(await setUpSync()).toMatchObject({ kind: 'needs-choice', reason: 'other-user' });
  joinsAndTypes('typed-by-bob');
  mockClient.sync.mockResolvedValue({
    state: remote,
    conflicts: [],
    downloaded: true,
    uploaded: false,
    version: 5,
  });
  expect(await setUpSync('replace')).toEqual({ kind: 'ready' });

  const copies = await listSafetyCopies(repository, TODAY);
  expect(copies.map(c => c.owner)).toEqual(['alice', null]);
  expect(copies[0].state).toEqual(secondReplaced);
  expect(copies[1].state).toEqual(firstReplaced);
});
