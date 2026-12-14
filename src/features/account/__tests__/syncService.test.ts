/**
 * The app side of the sync, with the sync client, the storage and the network replaced by fakes:
 * automatic set-up, owner of the sync state, sign-out, and no lost edit during a sync.
 */
import { state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { SyncApiError } from '@/features/sync/services/apiClient';
import { passwordSession } from '../services/passwordSession';
import * as service from '../services/syncService';

const mockClient = {
  status: jest.fn(),
  sync: jest.fn(),
  createAccount: jest.fn(),
  joinWithPassword: jest.fn(),
  ensureRecoverySeal: jest.fn(),
  restoreWithRecoveryCode: jest.fn(),
  leave: jest.fn(),
};
const mockStore = {
  loadDevice: jest.fn(),
  owner: jest.fn(),
  claim: jest.fn(),
  forget: jest.fn(),
};
let snapshot: { state: BudgetState | null } = { state: null };
const mockBudget = {
  getSnapshot: () => snapshot,
  flush: jest.fn(async () => undefined),
  replaceAll: jest.fn(async (next: BudgetState) => {
    snapshot = { state: next };
  }),
};
const mockTransport = jest.fn();
const mockCloseSession = jest.fn();

jest.mock('@/features/sync/services/syncClient', () => ({
  ...jest.requireActual('@/features/sync/services/syncClient'),
  createSyncClient: () => mockClient,
}));
jest.mock('@/services/store/instance', () => ({
  budgetStore: {
    getSnapshot: () => mockBudget.getSnapshot(),
    flush: () => mockBudget.flush(),
    replaceAll: (s: BudgetState) => mockBudget.replaceAll(s),
  },
  repository: {},
}));
// Created when the service module loads, before this file's constants: delegate lazily.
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
      }),
    },
  }),
}));
jest.mock('@/services/backend/syncTransport', () => ({
  syncTransport: (...args: unknown[]) => mockTransport(...args),
  deleteAccountOnServer: jest.fn(),
}));
jest.mock('../services/authService', () => ({ signOut: () => mockCloseSession() }));

const linked = { accountId: new Uint8Array(16).fill(0xab) };
const keys = { authSecret: 'Mn1-x', wrapKey: new Uint8Array(32).fill(1) };

beforeEach(() => {
  jest.clearAllMocks();
  passwordSession.clear();
  snapshot = { state: state({ txs: [tx({ id: 'a', amount: 100, date: '2026-10-01' })] }) };
  mockStore.owner.mockResolvedValue('alice');
  mockTransport.mockResolvedValue({ status: 200, body: { accountId: null } });
});

describe('syncNow', () => {
  it('keeps a change made while the sync was in flight, on top of what came from the server', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    const sent = snapshot.state as BudgetState;
    const remote = {
      ...sent,
      txs: [...sent.txs, tx({ id: 'remote', amount: 5, date: '2026-10-02' })],
    };
    mockClient.sync.mockImplementation(async () => {
      // The user adds an operation during the network round trip.
      snapshot = {
        state: { ...sent, txs: [...sent.txs, tx({ id: 'typed', amount: 7, date: '2026-10-02' })] },
      };
      return { state: remote, conflicts: [], downloaded: true, uploaded: false, version: 3 };
    });
    await service.syncNow();
    const ids = (snapshot.state as BudgetState).txs.map(t => t.id).sort();
    expect(ids).toEqual(['a', 'remote', 'typed']);
  });

  it('replaces the budget with the server one when nothing changed meanwhile', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    const remote = state({ txs: [tx({ id: 'r', amount: 1, date: '2026-10-02' })] });
    mockClient.sync.mockResolvedValue({
      state: remote,
      conflicts: [],
      downloaded: true,
      uploaded: false,
      version: 2,
    });
    await service.syncNow();
    expect(mockBudget.replaceAll).toHaveBeenCalledWith(remote);
  });

  it('never syncs another user’s state', async () => {
    mockStore.owner.mockResolvedValue('bob');
    mockStore.loadDevice.mockResolvedValue(linked);
    mockStore.forget.mockImplementationOnce(async () =>
      mockStore.loadDevice.mockResolvedValue(null),
    );
    expect(await service.syncNow()).toBeNull();
    expect(mockStore.forget).toHaveBeenCalled();
    expect(mockClient.sync).not.toHaveBeenCalled();
  });

  it('does nothing on a device that is not linked', async () => {
    mockStore.loadDevice.mockResolvedValue(null);
    expect(await service.syncNow()).toBeNull();
    expect(mockClient.sync).not.toHaveBeenCalled();
  });
});

describe('automatic set-up after sign-in', () => {
  it('first device: creates the account from the local budget, sealed with the password', async () => {
    mockStore.loadDevice.mockResolvedValue(null);
    passwordSession.remember('a@moni.test', keys);
    mockClient.createAccount.mockResolvedValue({ accountId: 'x', recoveryCode: 'CODE' });
    expect(await service.setUpSync()).toEqual({ kind: 'ready', recoveryCode: 'CODE' });
    expect(mockClient.createAccount).toHaveBeenCalledWith(snapshot.state, {
      sealWith: keys.wrapKey,
    });
  });

  it('new device: joins with the password, without any question', async () => {
    mockStore.loadDevice.mockResolvedValue(null);
    passwordSession.remember('a@moni.test', keys);
    mockTransport.mockResolvedValue({ status: 200, body: { accountId: 'ab'.repeat(16) } });
    mockClient.joinWithPassword.mockResolvedValue('joined');
    expect(await service.setUpSync()).toEqual({ kind: 'ready' });
    expect(mockClient.joinWithPassword).toHaveBeenCalledWith(keys.wrapKey);
  });

  it('joins instead when another device created the account meanwhile', async () => {
    mockStore.loadDevice.mockResolvedValue(null);
    passwordSession.remember('a@moni.test', keys);
    mockClient.createAccount.mockRejectedValue(new SyncApiError(409, { error: 'conflict' }));
    mockClient.joinWithPassword.mockResolvedValue('joined');
    expect(await service.setUpSync()).toEqual({ kind: 'ready' });
  });

  it('new device without the password keys: another way is needed', async () => {
    mockStore.loadDevice.mockResolvedValue(null);
    mockTransport.mockResolvedValue({ status: 200, body: { accountId: 'ab'.repeat(16) } });
    expect(await service.setUpSync()).toEqual({
      kind: 'needs-device',
      passwordAccount: true,
      passwordKnown: false,
    });
  });

  it('linked device: repairs the seal for the password, and shows the new code if replaced', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    passwordSession.remember('a@moni.test', keys);
    mockClient.ensureRecoverySeal.mockResolvedValue({ recoveryCode: 'NEW' });
    mockClient.sync.mockResolvedValue({
      state: snapshot.state,
      conflicts: [],
      downloaded: false,
      uploaded: true,
      version: 4,
    });
    expect(await service.setUpSync()).toEqual({ kind: 'ready', recoveryCode: 'NEW' });
  });

  it('never uses the sync state of another user: it is forgotten, the budget stays', async () => {
    mockStore.owner.mockResolvedValue('bob');
    mockStore.loadDevice.mockResolvedValue(null);
    mockClient.createAccount.mockResolvedValue({ accountId: 'x', recoveryCode: 'CODE' });
    await service.setUpSync();
    expect(mockStore.forget).toHaveBeenCalled();
    expect(mockStore.claim).toHaveBeenLastCalledWith('alice');
    expect(mockBudget.replaceAll).not.toHaveBeenCalled();
  });

  it('adopts an older state only when it points to this user’s account', async () => {
    mockStore.owner.mockResolvedValue(null);
    mockStore.loadDevice.mockResolvedValue(linked);
    mockTransport.mockResolvedValue({ status: 200, body: { accountId: 'ab'.repeat(16) } });
    await service.syncStatus().catch(() => undefined);
    expect(mockStore.forget).not.toHaveBeenCalled();
    mockTransport.mockResolvedValue({ status: 200, body: { accountId: 'cd'.repeat(16) } });
    mockClient.status.mockResolvedValue({ linked: false });
    await service.syncStatus();
    expect(mockStore.forget).toHaveBeenCalled();
  });
});

describe('sign-out', () => {
  it('leaves the account, forgets the keys and closes the session', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.leave.mockResolvedValue(undefined);
    await service.signOutAndForget();
    expect(mockClient.leave).toHaveBeenCalled();
    expect(mockStore.forget).toHaveBeenCalled();
    expect(mockCloseSession).toHaveBeenCalled();
  });

  it('signs out offline too', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.leave.mockRejectedValue(new Error('offline'));
    await service.signOutAndForget();
    expect(mockStore.forget).toHaveBeenCalled();
    expect(mockCloseSession).toHaveBeenCalled();
  });
});
