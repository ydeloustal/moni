/**
 * « Remplacer » with the real storage (SQLite in memory) and the real budget store: the replaced budget is
 * kept apart from the snapshots and survives syncs, loads and checkpoints until restored; what is typed
 * between the replacement and the first sync is merged with the account's budget, not lost.
 * Only the network (Supabase, sync client) and the keychain are fakes.
 */
import { addTx } from '@/features/budget/domain/actions';
import type { LinkedDevice } from '@/features/sync/services/syncStore';
import { loadBudget, readSafetyCopy, saveSnapshot } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import { state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { passwordSession } from '../services/passwordSession';
import { setUpSync, syncNow } from '../services/syncService';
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
jest.mock('@/services/backend/supabase', () => ({
  supabase: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { id: 'alice', email: 'a@moni.test', app_metadata: { providers: ['email'] } },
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

const mockClient = { joinWithPassword: jest.fn(), sync: jest.fn() };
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

it('« Remplacer »: dedicated copy kept and restorable, typing before the first sync not lost', async () => {
  await budgetStore.init(TODAY);
  type('old-1');
  type('old-2');
  await budgetStore.flush();
  const replaced = budgetStore.getSnapshot().state as BudgetState;
  passwordSession.remember('a@moni.test', {
    authSecret: 'Mn1-x',
    wrapKey: new Uint8Array(32).fill(1),
  } as never);

  // Budget made without an account, account already on the server: the user is asked.
  expect(await setUpSync()).toEqual({
    kind: 'needs-choice',
    reason: 'unknown-owner',
    accountExists: true,
  });

  const remote = state({ txs: [tx({ id: 'account-1', amount: 900, date: '2026-12-10' })] });
  let answer: (value: unknown) => void = () => undefined;
  mockClient.joinWithPassword.mockImplementation(async () => {
    type('typed-during-join');
    await mockClientStore?.saveDevice(linkedDevice);
    return 'joined';
  });
  mockClient.sync.mockImplementation(
    () =>
      new Promise(resolve => {
        answer = resolve;
      }),
  );

  expect(await setUpSync('replace')).toEqual({ kind: 'ready' });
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
  // Not the server's own state: the automatic sync sends these operations next.
  expect(isAppliedBySync(after)).toBe(false);

  // N1/N6: three loads and a checkpoint (and more snapshots) do not touch the dedicated copy.
  for (let i = 0; i < 3; i++) expect((await loadBudget(repository, TODAY)).kind).toBe('ok');
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000);
  await budgetStore.checkpoint();
  clock.mockRestore();
  for (let i = 0; i < 3; i++) await saveSnapshot(repository, after as BudgetState);
  const snapshots = await repository.readSnapshots();
  expect(snapshots.some(json => json.includes('"old-1"'))).toBe(false);

  const copy = await readSafetyCopy(repository, TODAY);
  expect(copy?.state).toEqual(replaced);
  expect(ids(copy?.state ?? null)).toEqual(['old-1', 'old-2']);

  // Restorable: it becomes the local budget again (and is synced like any change).
  await budgetStore.replaceAll(copy?.state as BudgetState);
  expect(ids(budgetStore.getSnapshot().state)).toEqual(['old-1', 'old-2']);
  const reloaded = await loadBudget(repository, TODAY);
  expect(reloaded.kind === 'ok' ? ids(reloaded.state) : reloaded.kind).toEqual(['old-1', 'old-2']);
});
