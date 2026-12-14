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
  record: StoredRecord;
  log: string[];
  synced: { number: number; hash: string; base: BudgetState } | null;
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
} {
  return {
    async loadDevice() {
      await repository.open();
      const [json, secretJson] = await Promise.all([
        repository.readSyncState(),
        secureStorage.get(SECRETS_KEY),
      ]);
      if (!json || !secretJson) return null;
      const pub = JSON.parse(json) as PublicPart;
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
          ? { number: pub.synced.number, hash: bin(pub.synced.hash), base: pub.synced.base }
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
        record: encodeRecord(device.record),
        log: device.log.map(b64),
        synced: device.synced
          ? {
              number: device.synced.number,
              hash: b64(device.synced.hash),
              base: device.synced.base,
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
        }),
      );
    },

    async forget() {
      await repository.open();
      await repository.writeSyncState(null);
      await secureStorage.remove(SECRETS_KEY);
      await secureStorage.remove(PENDING_KEY);
    },
  };
}
