/**
 * The app side of the sync, with the sync client, the storage and the network replaced by fakes:
 * automatic set-up, owner of the sync state and of the local budget, sign-out, no lost edit during a sync,
 * account actions that never wait for a stuck sync.
 */
import { state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { SyncApiError } from '@/features/sync/services/apiClient';
import { emptyState } from '@/features/budget/domain/state';
import { attachAccountSyncEngine } from '../sync/accountSync';
import type { SyncEngine } from '../sync/syncEngine';
import { passwordSession } from '../services/passwordSession';
import * as service from '../services/syncService';

const mockClient = {
  status: jest.fn(),
  sync: jest.fn(),
  createAccount: jest.fn(),
  joinWithPassword: jest.fn(),
  ensureRecoveryKey: jest.fn<Promise<{ state: string; recoveryCode?: string }>, unknown[]>(),
  recoveryCode: jest.fn(),
  restoreWithRecoveryCode: jest.fn(),
  leave: jest.fn(),
  revokeDevice: jest.fn(),
  devices: jest.fn(),
};
const mockStore = {
  loadDevice: jest.fn(),
  saveDevice: jest.fn(),
  loadPending: jest.fn(),
  savePending: jest.fn(),
  owner: jest.fn(),
  claim: jest.fn(),
  forget: jest.fn(),
  budgetOwner: jest.fn(),
  setBudgetOwner: jest.fn(),
  adoptBase: jest.fn(async () => null),
  setAdoptBase: jest.fn(),
};
/** The store handed to the sync client (what a running client can still write). */
let mockClientStore: { saveDevice: (d: unknown) => Promise<void> } | null = null;
const mockConfirmPassword = jest.fn();
const mockUnlock = jest.fn();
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
  createSyncClient: (options: { store: typeof mockClientStore }) => {
    mockClientStore = options.store;
    return mockClient;
  },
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
jest.mock('../services/authService', () => ({
  signOut: () => mockCloseSession(),
  confirmPassword: (password: string) => mockConfirmPassword(password),
  unlockWithPassword: (email: string, password: string) => mockUnlock(email, password),
}));

const linked = { accountId: new Uint8Array(16).fill(0xab) };
const keys = { authSecret: 'Mn1-x', wrapKey: new Uint8Array(32).fill(1) };

beforeEach(() => {
  jest.clearAllMocks();
  mockClient.ensureRecoveryKey.mockResolvedValue({ state: 'ok' });
  passwordSession.clear();
  snapshot = { state: state({ txs: [tx({ id: 'a', amount: 100, date: '2026-10-01' })] }) };
  mockStore.owner.mockResolvedValue('alice');
  mockStore.budgetOwner.mockResolvedValue('alice');
  mockTransport.mockResolvedValue({ status: 200, body: { accountId: null } });
  attachAccountSyncEngine(null);
});

const ACCOUNT_EXISTS = { status: 200, body: { accountId: 'ab'.repeat(16) } };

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

  it('linked device: settles the recovery key with the password, and offers the new code if replaced', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    passwordSession.remember('a@moni.test', keys);
    mockClient.ensureRecoveryKey.mockResolvedValue({ state: 'rotated', recoveryCode: 'NEW' });
    mockClient.sync.mockResolvedValue({
      state: snapshot.state,
      conflicts: [],
      downloaded: false,
      uploaded: true,
      version: 4,
    });
    expect(await service.setUpSync()).toEqual({
      kind: 'ready',
      recoveryCode: 'NEW',
      renewed: true,
    });
    expect(mockClient.ensureRecoveryKey).toHaveBeenCalledWith({
      wrapKey: keys.wrapKey,
      passwordAccount: true,
      mayRotate: true,
    });
  });

  it('linked device offline: the recovery key is settled later, the set-up is ready anyway', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.ensureRecoveryKey.mockRejectedValue(new Error('offline'));
    expect(await service.setUpSync()).toEqual({ kind: 'ready' });
  });

  it('syncNow learns the recovery key in the background once, never replacing it', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.sync.mockResolvedValue({
      state: snapshot.state,
      conflicts: [],
      downloaded: false,
      uploaded: false,
      version: 4,
    });
    await service.forgetThisDevice();
    await service.syncNow();
    await waitForSync();
    await service.syncNow();
    await waitForSync();
    expect(mockClient.ensureRecoveryKey).toHaveBeenCalledTimes(1);
    expect(mockClient.ensureRecoveryKey).toHaveBeenCalledWith({
      wrapKey: undefined,
      passwordAccount: true,
      mayRotate: false,
    });
  });

  it('never uses the sync state of another user: it is forgotten, the budget stays', async () => {
    mockStore.owner.mockResolvedValue('bob');
    mockStore.budgetOwner.mockResolvedValue('bob');
    mockStore.loadDevice.mockResolvedValue(null);
    expect(await service.setUpSync()).toMatchObject({ kind: 'needs-choice', reason: 'other-user' });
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

describe('owner of the local budget (another user, or an account that already has a budget)', () => {
  beforeEach(() => mockStore.loadDevice.mockResolvedValue(null));

  it('empty local budget: linked at once, whoever used the device before', async () => {
    snapshot = { state: emptyState('2026-12-15') };
    mockStore.budgetOwner.mockResolvedValue('bob');
    mockClient.createAccount.mockResolvedValue({ accountId: 'x', recoveryCode: 'CODE' });
    expect(await service.setUpSync()).toEqual({ kind: 'ready', recoveryCode: 'CODE' });
    expect(mockStore.setBudgetOwner).toHaveBeenCalledWith('alice');
  });

  it('budget with no recorded owner, no sync account yet: asks too, « use it » in one tap', async () => {
    mockStore.budgetOwner.mockResolvedValue(null);
    expect(await service.setUpSync()).toEqual({
      kind: 'needs-choice',
      reason: 'unknown-owner',
      accountExists: false,
    });
    expect(mockClient.createAccount).not.toHaveBeenCalled();
    mockClient.createAccount.mockResolvedValue({ accountId: 'x', recoveryCode: 'CODE' });
    expect(await service.setUpSync('merge')).toEqual({ kind: 'ready', recoveryCode: 'CODE' });
    expect(mockClient.createAccount).toHaveBeenCalledWith(snapshot.state, {});
    expect(mockStore.setBudgetOwner).toHaveBeenCalledWith('alice');
  });

  it('budget of another user: asks, and never creates nor joins an account before the choice', async () => {
    mockStore.budgetOwner.mockResolvedValue('bob');
    passwordSession.remember('a@moni.test', keys);
    expect(await service.setUpSync()).toEqual({
      kind: 'needs-choice',
      reason: 'other-user',
      accountExists: false,
    });
    mockTransport.mockResolvedValue(ACCOUNT_EXISTS);
    expect(await service.setUpSync()).toMatchObject({ kind: 'needs-choice', reason: 'other-user' });
    expect(mockClient.createAccount).not.toHaveBeenCalled();
    expect(mockClient.joinWithPassword).not.toHaveBeenCalled();
    expect(mockStore.setBudgetOwner).not.toHaveBeenCalled();
    // The other ways of joining refuse too.
    await expect(service.restoreWithCode('CODE')).rejects.toThrow('not been settled');
    await expect(service.requestDevice()).rejects.toThrow('not been settled');
    await expect(service.joinWithPassword()).rejects.toThrow('not been settled');
    expect(mockClient.restoreWithRecoveryCode).not.toHaveBeenCalled();
  });

  it('budget made without an account while the account already has one: asks', async () => {
    mockStore.budgetOwner.mockResolvedValue(null);
    mockTransport.mockResolvedValue(ACCOUNT_EXISTS);
    passwordSession.remember('a@moni.test', keys);
    expect(await service.setUpSync()).toEqual({
      kind: 'needs-choice',
      reason: 'unknown-owner',
      accountExists: true,
    });
    expect(mockClient.joinWithPassword).not.toHaveBeenCalled();
  });

  it('"merge": the local budget joins the account (and is now this user’s)', async () => {
    mockStore.budgetOwner.mockResolvedValue('bob');
    mockClient.createAccount.mockResolvedValue({ accountId: 'x', recoveryCode: 'CODE' });
    expect(await service.setUpSync('merge')).toEqual({ kind: 'ready', recoveryCode: 'CODE' });
    expect(mockStore.setBudgetOwner).toHaveBeenCalledWith('alice');
    expect(mockClient.createAccount).toHaveBeenCalledWith(snapshot.state, {});
  });
  // « Remplacer » runs against the real storage: replaceBudget.test.ts.
});

/** Lets the sync started without waiting (syncAfterChange) finish. */
const waitForSync = () => new Promise(resolve => setTimeout(resolve, 0));

describe('device removal', () => {
  it('an email account gives its password: the new recovery key is sealed with it', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockUnlock.mockResolvedValue(keys);
    mockClient.revokeDevice.mockResolvedValue({ recoveryCode: 'NEW' });
    // Never blocked by the password (E1): without it, the client drops the stale seal.
    expect(await service.revokeDevice('d2')).toEqual({ recoveryCode: 'NEW' });
    expect(mockClient.revokeDevice).toHaveBeenLastCalledWith('d2', {});
    expect(mockUnlock).not.toHaveBeenCalled();
    expect(await service.revokeDevice('d2', 'Fictif-2026')).toEqual({ recoveryCode: 'NEW' });
    expect(mockUnlock).toHaveBeenCalledWith('a@moni.test', 'Fictif-2026');
    expect(mockClient.revokeDevice).toHaveBeenCalledWith('d2', { sealWith: keys.wrapKey });
  });
});

describe('recovery kit', () => {
  it('shows the code this device keeps; learns it first when it does not know it yet', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.recoveryCode.mockResolvedValueOnce('KIT');
    expect(await service.recoveryKit()).toBe('KIT');
    mockClient.recoveryCode.mockResolvedValueOnce(null).mockResolvedValueOnce('LEARNED');
    expect(await service.recoveryKit()).toBe('LEARNED');
    expect(mockClient.ensureRecoveryKey).toHaveBeenLastCalledWith(
      expect.objectContaining({ mayRotate: false }),
    );
  });
});

describe('account actions never wait for a stuck sync', () => {
  it('revokeDevice finishes while the automatic sync is blocked', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockUnlock.mockResolvedValue(keys);
    mockClient.revokeDevice.mockResolvedValue({ recoveryCode: 'NEW' });
    const stuck = { request: jest.fn(() => new Promise(() => undefined)) };
    attachAccountSyncEngine(stuck as unknown as SyncEngine);
    await expect(service.revokeDevice('d2', 'pw')).resolves.toEqual({ recoveryCode: 'NEW' });
    expect(stuck.request).toHaveBeenCalledWith('manual');
  });

  it('revokeDevice finishes while a direct sync never answers', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockUnlock.mockResolvedValue(keys);
    mockClient.revokeDevice.mockResolvedValue({ recoveryCode: 'NEW' });
    let release: (value: unknown) => void = () => undefined;
    mockClient.sync.mockImplementation(() => new Promise((_, reject) => (release = reject)));
    await expect(service.revokeDevice('d2', 'pw')).resolves.toEqual({ recoveryCode: 'NEW' });
    await waitForSync();
    expect(mockClient.sync).toHaveBeenCalled();
    release(new Error('offline')); // the sync in flight ends, for the next tests
    await waitForSync();
  });
});

describe('after forgetting this device', () => {
  it('a client still running (leave in the background) writes nothing any more', async () => {
    mockStore.loadDevice.mockResolvedValue(linked);
    mockClient.leave.mockImplementation(() => new Promise(() => undefined));
    jest.useFakeTimers();
    try {
      const signingOut = service.signOutAndForget();
      await jest.advanceTimersByTimeAsync(5_000);
      await signingOut;
    } finally {
      jest.useRealTimers();
    }
    const stale = mockClientStore;
    expect(stale).not.toBeNull();
    await stale?.saveDevice({ accountId: linked.accountId });
    expect(mockStore.saveDevice).not.toHaveBeenCalled();
    expect(mockStore.forget).toHaveBeenCalled();
  });
});

describe('account deletion', () => {
  it('an email account gives its password again before anything is deleted', async () => {
    const { deleteAccountOnServer } = jest.requireMock('@/services/backend/syncTransport');
    await expect(service.deleteAccount()).rejects.toThrow('Password required');
    mockConfirmPassword.mockRejectedValueOnce(new Error('Mot de passe incorrect.'));
    await expect(service.deleteAccount('Mauvais-2026')).rejects.toThrow('incorrect');
    expect(deleteAccountOnServer).not.toHaveBeenCalled();
    mockConfirmPassword.mockResolvedValueOnce(undefined);
    await service.deleteAccount('Fictif-2026');
    expect(mockConfirmPassword).toHaveBeenLastCalledWith('Fictif-2026');
    expect(deleteAccountOnServer).toHaveBeenCalledTimes(1);
  });
});
