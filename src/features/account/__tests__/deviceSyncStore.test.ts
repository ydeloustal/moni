/**
 * Where this device keeps its sync state: the owner of the local budget survives a sign-out and is erased
 * with "Erase all my data"; a write prepared from an older read never takes back a key or a statement.
 */
import type { LinkedDevice } from '@/features/sync/services/syncStore';
import type { BudgetRepository } from '@/services/storage/types';
import { deviceSyncStore } from '../services/deviceSyncStore';

const mockValues = new Map<string, string>();
jest.mock('@/services/secure/secureStorage', () => {
  return {
    secureStorage: {
      get: async (k: string) => mockValues.get(k) ?? null,
      set: async (k: string, v: string) => void mockValues.set(k, v),
      remove: async (k: string) => void mockValues.delete(k),
    },
  };
});

function fakeRepository() {
  let syncState: string | null = null;
  const repository = {
    open: async () => undefined,
    readSyncState: async () => syncState,
    writeSyncState: async (json: string | null) => {
      syncState = json;
    },
    clearAll: async () => {
      syncState = null;
    },
  };
  return repository as unknown as BudgetRepository;
}

const bytes = (length: number, fill: number) => new Uint8Array(length).fill(fill);

function device(overrides: Partial<LinkedDevice> = {}): LinkedDevice {
  return {
    accountId: bytes(16, 1),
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
    ...overrides,
  };
}

describe('device sync store', () => {
  it('remembers the owner of the local budget after a sign-out, and forgets it with the data', async () => {
    const repository = fakeRepository();
    const store = deviceSyncStore(repository);
    expect(await store.budgetOwner()).toBeNull();
    await store.claim('alice');
    await store.saveDevice(device());
    expect(await store.budgetOwner()).toBe('alice');

    await store.forget();
    expect(await store.loadDevice()).toBeNull();
    expect(await store.owner()).toBeUndefined();
    expect(await store.budgetOwner()).toBe('alice');

    await store.setBudgetOwner('bob');
    expect(await store.budgetOwner()).toBe('bob');
    await repository.clearAll();
    expect(await store.budgetOwner()).toBeNull();
  });

  it('keeps the recovery key in the keychain only, never forgets it on an older write', async () => {
    const repository = fakeRepository();
    const store = deviceSyncStore(repository);
    await store.claim('alice');
    const rk = bytes(32, 42);
    await store.saveDevice(device({ recoveryKey: rk }));
    expect((await store.loadDevice())?.recoveryKey).toEqual(rk);
    const encoded = Buffer.from(rk).toString('base64');
    expect(await repository.readSyncState()).not.toContain(encoded);
    expect([...mockValues.values()].join()).toContain(encoded);
    // A write prepared before the key was learned keeps it.
    await store.saveDevice(device());
    expect((await store.loadDevice())?.recoveryKey).toEqual(rk);
    await store.forget();
    expect([...mockValues.values()].join()).not.toContain(encoded);
  });

  it('reads a state saved before budget owners: the budget is its user’s', async () => {
    const repository = fakeRepository();
    const store = deviceSyncStore(repository);
    await store.claim('alice');
    await store.saveDevice(device());
    const json = JSON.parse((await repository.readSyncState()) as string);
    delete json.budgetOwner;
    await repository.writeSyncState(JSON.stringify(json));
    expect(await store.budgetOwner()).toBe('alice');
  });

  it('never takes back a statement, a key or a newer version (two writes from older reads)', async () => {
    const store = deviceSyncStore(fakeRepository());
    await store.claim('alice');
    const rotated = device({
      log: [bytes(8, 10), bytes(8, 11), bytes(8, 12)],
      dataKeys: { 1: bytes(32, 7), 2: bytes(32, 8) },
      synced: { number: 5, hash: bytes(32, 9), base: {} as never, epoch: 2 },
    });
    const stale = device({
      synced: { number: 4, hash: bytes(32, 1), base: {} as never, epoch: 1 },
    });
    await Promise.all([store.saveDevice(rotated), store.saveDevice(stale)]);
    const kept = await store.loadDevice();
    expect(kept?.log).toHaveLength(3);
    expect(Object.keys(kept?.dataKeys ?? {})).toEqual(['1', '2']);
    expect(kept?.synced?.number).toBe(5);
  });

  it('keeps the base of « Remplacer » across a restart and a link, and drops it with the sync state', async () => {
    const repository = fakeRepository();
    const base = { schemaVersion: 1, txs: [] } as never;
    await deviceSyncStore(repository).setAdoptBase(base);
    const restarted = deviceSyncStore(repository);
    expect(await restarted.adoptBase()).toEqual(base);
    await restarted.claim('alice');
    await restarted.setBudgetOwner('alice');
    await restarted.saveDevice(device());
    expect(await deviceSyncStore(repository).adoptBase()).toEqual(base);
    expect(await restarted.loadDevice()).not.toBeNull();
    await restarted.setAdoptBase(null);
    expect(await restarted.adoptBase()).toBeNull();
    expect(await restarted.loadDevice()).not.toBeNull();
    await restarted.setAdoptBase(base);
    await restarted.forget();
    expect(await restarted.adoptBase()).toBeNull();
    expect(await restarted.budgetOwner()).toBe('alice');
  });
});
