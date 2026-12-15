/**
 * In-memory SyncRepository: the LOCAL dev server and the tests. Nothing is written to disk.
 * `store` stays inspectable so that tests can check that nothing readable ever reaches the server.
 */
import type { DeviceLogState } from '@/features/sync/domain/crypto/deviceLog';
import type {
  StoredChallenge,
  StoredDeviceRequest,
  StoredHead,
  StoredSession,
  SyncRepository,
} from './repository';

export interface MemoryAccount {
  id: string;
  userId: string | null;
  log: Uint8Array[];
  logState: DeviceLogState;
  wraps: Uint8Array[];
  confirmations: Map<string, Uint8Array>;
  versions: Map<number, Uint8Array>;
  head: StoredHead;
  recoverySeal: Uint8Array | null;
  recoveryShare: Uint8Array | null;
}

export interface MemoryStore {
  accounts: Map<string, MemoryAccount>;
  /** Hex device id → hex account id. */
  devices: Map<string, string>;
  challenges: Map<string, StoredChallenge>;
  sessions: Map<string, StoredSession>;
  deviceRequests: Map<string, StoredDeviceRequest>;
}

export function memoryRepository(): SyncRepository & { store: MemoryStore } {
  const store: MemoryStore = {
    accounts: new Map(),
    devices: new Map(),
    challenges: new Map(),
    sessions: new Map(),
    deviceRequests: new Map(),
  };

  return {
    store,
    async getAccount(id) {
      const account = store.accounts.get(id);
      if (!account) return null;
      // Tests play a malicious server by editing `log` and `logState` directly: serve them as they are.
      return {
        logState: account.logState,
        id: account.id,
        userId: account.userId,
        log: [...account.log],
        wraps: [...account.wraps],
        confirmations: new Map(account.confirmations),
        head: account.head,
        recoverySeal: account.recoverySeal,
        recoveryShare: account.recoveryShare,
      };
    },
    async accountIdForDevice(deviceId) {
      return store.devices.get(deviceId) ?? null;
    },
    async accountIdForUser(userId) {
      for (const account of store.accounts.values()) {
        if (account.userId === userId) return account.id;
      }
      return null;
    },
    async createAccount({ account, logState, firstDevice, version }) {
      if (store.accounts.has(account.id) || store.devices.has(firstDevice)) return 'conflict';
      if (account.userId && (await this.accountIdForUser(account.userId))) return 'conflict';
      store.accounts.set(account.id, {
        ...account,
        logState,
        versions: new Map([[1, version]]),
      });
      store.devices.set(firstDevice, account.id);
      return 'created';
    },
    async appendLog(accountId, expectedSeq, change) {
      const account = store.accounts.get(accountId);
      if (!account || account.logState.head.seq !== expectedSeq) return false;
      account.log = [...account.log, ...change.statements];
      account.logState = change.logState;
      account.wraps.push(...change.wraps);
      change.confirmations.forEach((value, key) => account.confirmations.set(key, value));
      change.newDevices.forEach(id => store.devices.set(id, accountId));
      if (change.recoverySeal !== undefined) account.recoverySeal = change.recoverySeal;
      if (change.recoveryShare !== undefined) account.recoveryShare = change.recoveryShare;
      return true;
    },
    async putVersion(accountId, expectedNumber, version, versionsKept) {
      const account = store.accounts.get(accountId);
      if (!account || account.head.number !== expectedNumber) return false;
      account.versions.set(version.number, version.bytes);
      account.head = { number: version.number, hash: version.hash };
      for (const number of account.versions.keys()) {
        if (number <= account.head.number - versionsKept) account.versions.delete(number);
      }
      return true;
    },
    async getVersion(accountId, number) {
      return store.accounts.get(accountId)?.versions.get(number) ?? null;
    },
    async saveChallenge(key, challenge) {
      store.challenges.set(key, challenge);
    },
    async takeChallenge(key) {
      const challenge = store.challenges.get(key) ?? null;
      store.challenges.delete(key);
      return challenge;
    },
    async saveSession(key, session) {
      store.sessions.set(key, session);
    },
    async getSession(key) {
      return store.sessions.get(key) ?? null;
    },
    async deleteSession(key) {
      store.sessions.delete(key);
    },
    async setRecoverySeal(accountId, expectedSeq, seal) {
      const account = store.accounts.get(accountId);
      if (!account || account.logState.head.seq !== expectedSeq) return false;
      account.recoverySeal = seal;
      return true;
    },
    async setRecoveryShare(accountId, expectedSeq, share) {
      const account = store.accounts.get(accountId);
      if (!account || account.logState.head.seq !== expectedSeq) return false;
      account.recoveryShare = share;
      return true;
    },
    async saveDeviceRequest(request) {
      store.deviceRequests.set(request.id, { ...request });
    },
    async updateDeviceRequest(next, expected) {
      const stored = store.deviceRequests.get(next.id);
      if (
        !stored ||
        stored.status !== expected.status ||
        (stored.approver?.deviceId ?? null) !== (expected.approver?.deviceId ?? null) ||
        (stored.requesterNonce === null) !== (expected.requesterNonce === null) ||
        (stored.reservedAt ?? null) !== (expected.reservedAt ?? null)
      ) {
        return false;
      }
      store.deviceRequests.set(next.id, { ...next });
      return true;
    },
    async getDeviceRequest(id) {
      const request = store.deviceRequests.get(id);
      return request ? { ...request } : null;
    },
    async listDeviceRequests(accountId) {
      return [...store.deviceRequests.values()]
        .filter(r => r.accountId === accountId)
        .map(r => ({ ...r }));
    },
  };
}

/** True when something in the store contains `marker` in clear (encrypted data must never leak it). */
export function storeContains(store: MemoryStore, marker: Uint8Array): boolean {
  const contains = (bytes: Uint8Array) => {
    outer: for (let i = 0; i + marker.length <= bytes.length; i++) {
      for (let j = 0; j < marker.length; j++) if (bytes[i + j] !== marker[j]) continue outer;
      return true;
    }
    return false;
  };
  for (const account of store.accounts.values()) {
    const blobs = [
      ...account.log,
      ...account.wraps,
      ...account.versions.values(),
      ...account.confirmations.values(),
      ...(account.recoverySeal ? [account.recoverySeal] : []),
      ...(account.recoveryShare ? [account.recoveryShare] : []),
    ];
    if (blobs.some(contains)) return true;
  }
  return false;
}
