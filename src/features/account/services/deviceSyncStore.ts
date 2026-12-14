/**
 * Where this device keeps its part of the sync (SyncStore):
 * - the secrets (signing and key-exchange keys, data keys) in the system keychain only;
 * - the public part (account, device record, signed log, last agreed version and its budget) through the
 *   BudgetRepository, next to the budget itself.
 */
import { encodeBinary } from '@/features/sync/domain/api';
import type { LinkedDevice, PendingPairing, SyncStore } from '@/features/sync/services/syncStore';
import { secureStorage } from '@/services/secure/secureStorage';
import type { BudgetRepository } from '@/services/storage/types';
import type { BudgetState } from '@/types/domain';
import { fromBase64 } from '@/utils/base64';

const SECRETS_KEY = 'moni.sync.device';
const PENDING_KEY = 'moni.sync.pending';

const b64 = encodeBinary;
const bin = fromBase64;

interface StoredRecord {
  deviceId: string;
  signPublic: string;
  kemPublic: string;
  maxFormat: number;
}

interface PublicPart {
  version: 1;
  accountId: string;
  /** Moni user this sync state belongs to (absent before 14/12/2026). */
  userId?: string;
  record: StoredRecord;
  log: string[];
  synced: { number: number; hash: string; base: BudgetState; epoch?: number } | null;
}

interface SecretPart {
  deviceId: string;
  signSecret: string;
  kemSecret: string;
  dataKeys: Record<string, string>;
}

const encodeRecord = (r: LinkedDevice['record']): StoredRecord => ({
  deviceId: b64(r.deviceId),
  signPublic: b64(r.signPublic),
  kemPublic: b64(r.kemPublic),
  maxFormat: r.maxFormat,
});

const decodeRecord = (r: StoredRecord): LinkedDevice['record'] => ({
  deviceId: bin(r.deviceId),
  signPublic: bin(r.signPublic),
  kemPublic: bin(r.kemPublic),
  maxFormat: r.maxFormat,
});

export function deviceSyncStore(repository: BudgetRepository): SyncStore & {
  /** Forgets this device's sync state and keys (sign-out, account deletion). */
  forget(): Promise<void>;
  /** The user of the stored sync state: undefined if none is stored, null if saved before owners. */
  owner(): Promise<string | null | undefined>;
  /** States that the sync state belongs to this user from now on (written at every save). */
  claim(userId: string): Promise<void>;
} {
  let owner: string | null = null;

  async function readPublic(): Promise<PublicPart | null> {
    await repository.open();
    const json = await repository.readSyncState();
    return json ? (JSON.parse(json) as PublicPart) : null;
  }

  return {
    async owner() {
      const pub = await readPublic();
      return pub ? (pub.userId ?? null) : undefined;
    },

    async claim(userId) {
      owner = userId;
      const pub = await readPublic();
      if (pub && pub.userId !== userId) {
        await repository.writeSyncState(JSON.stringify({ ...pub, userId }));
      }
    },

    async loadDevice() {
      await repository.open();
      const [json, secretJson] = await Promise.all([
        repository.readSyncState(),
        secureStorage.get(SECRETS_KEY),
      ]);
      if (!json || !secretJson) return null;
      const pub = JSON.parse(json) as PublicPart;
      // Another user's sync state is never used: the caller forgets it (syncService).
      if (owner && pub.userId && pub.userId !== owner) return null;
      const secret = JSON.parse(secretJson) as SecretPart;
      // Keys and state from two different devices (restored backup, reinstall): unusable.
      if (secret.deviceId !== pub.record.deviceId) return null;
      return {
        accountId: bin(pub.accountId),
        record: decodeRecord(pub.record),
        secrets: {
          deviceId: bin(secret.deviceId),
          signSecret: bin(secret.signSecret),
          kemSecret: bin(secret.kemSecret),
        },
        log: pub.log.map(bin),
        dataKeys: Object.fromEntries(
          Object.entries(secret.dataKeys).map(([epoch, key]) => [Number(epoch), bin(key)]),
        ),
        synced: pub.synced
          ? {
              number: pub.synced.number,
              hash: bin(pub.synced.hash),
              base: pub.synced.base,
              ...(pub.synced.epoch ? { epoch: pub.synced.epoch } : {}),
            }
          : null,
      };
    },

    async saveDevice(device) {
      await repository.open();
      const secret: SecretPart = {
        deviceId: b64(device.secrets.deviceId),
        signSecret: b64(device.secrets.signSecret),
        kemSecret: b64(device.secrets.kemSecret),
        dataKeys: Object.fromEntries(
          Object.entries(device.dataKeys).map(([epoch, key]) => [epoch, b64(key)]),
        ),
      };
      const pub: PublicPart = {
        version: 1,
        accountId: b64(device.accountId),
        ...(owner ? { userId: owner } : {}),
        record: encodeRecord(device.record),
        log: device.log.map(b64),
        synced: device.synced
          ? {
              number: device.synced.number,
              hash: b64(device.synced.hash),
              base: device.synced.base,
              ...(device.synced.epoch ? { epoch: device.synced.epoch } : {}),
            }
          : null,
      };
      // Secrets first: a crash in between leaves keys without state, which reads as "not linked".
      await secureStorage.set(SECRETS_KEY, JSON.stringify(secret));
      await repository.writeSyncState(JSON.stringify(pub));
    },

    async loadPending() {
      const json = await secureStorage.get(PENDING_KEY);
      if (!json) return null;
      const p = JSON.parse(json) as {
        record: StoredRecord;
        signSecret: string;
        kemSecret: string;
        secret: string;
        request?: {
          id: string;
          answer?: { accountId: string; approverId: string; approverNonce: string };
        };
      };
      const record = decodeRecord(p.record);
      const pending: PendingPairing = {
        record,
        secrets: {
          deviceId: record.deviceId,
          signSecret: bin(p.signSecret),
          kemSecret: bin(p.kemSecret),
        },
        secret: bin(p.secret),
        ...(p.request
          ? {
              request: {
                id: p.request.id,
                ...(p.request.answer
                  ? {
                      answer: {
                        ...p.request.answer,
                        approverNonce: bin(p.request.answer.approverNonce),
                      },
                    }
                  : {}),
              },
            }
          : {}),
      };
      return pending;
    },

    async savePending(pending) {
      if (!pending) {
        await secureStorage.remove(PENDING_KEY);
        return;
      }
      await secureStorage.set(
        PENDING_KEY,
        JSON.stringify({
          record: encodeRecord(pending.record),
          signSecret: b64(pending.secrets.signSecret),
          kemSecret: b64(pending.secrets.kemSecret),
          secret: b64(pending.secret),
          ...(pending.request
            ? {
                request: {
                  id: pending.request.id,
                  ...(pending.request.answer
                    ? {
                        answer: {
                          ...pending.request.answer,
                          approverNonce: b64(pending.request.answer.approverNonce),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        }),
      );
    },

    async forget() {
      owner = null;
      await repository.open();
      await repository.writeSyncState(null);
      await secureStorage.remove(SECRETS_KEY);
      await secureStorage.remove(PENDING_KEY);
    },
  };
}
