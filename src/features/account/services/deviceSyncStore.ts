/**
 * Where this device keeps its part of the sync (SyncStore):
 * - the secrets (signing and key-exchange keys, data keys, the account's recovery key since 15/12/2026) in
 *   the system keychain only (Web: the site's storage, like the device's other keys);
 * - the public part (account, device record, signed log, last agreed version and its budget) through the
 *   BudgetRepository, next to the budget itself.
 *
 * It also remembers which Moni user the LOCAL BUDGET belongs to (`budgetOwner`), even after a sign-out: when
 * someone else signs in on this device, their account never receives this budget without asking. Kept in the
 * same record, so that "Erase all my data" (BudgetRepository.clearAll) forgets it with the budget.
 */
import { encodeBinary } from '@/features/sync/domain/api';
import { equalBytes } from '@/features/sync/domain/crypto/bytes';
import { replayDeviceLog } from '@/features/sync/domain/crypto/deviceLog';
import { deriveRecoveryKeys } from '@/features/sync/domain/crypto/recoveryCode';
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

interface LinkedPart {
  version: 1;
  accountId: string;
  /** Moni user this sync state belongs to (absent before 14/12/2026). */
  userId?: string;
  record: StoredRecord;
  log: string[];
  synced: { number: number; hash: string; base: BudgetState; epoch?: number } | null;
}

/** Stored record: the linked device's public part, or only the budget's owner once the device is forgotten. */
type PublicPart = {
  version: 1;
  budgetOwner?: string;
  /**
   * « Remplacer »: the empty budget written in place of the replaced one, base of the merge done by the
   * first sync (kept here so that a restart before that sync changes nothing).
   */
  adoptBase?: BudgetState;
} & (LinkedPart | { [K in keyof LinkedPart]?: undefined });

const isLinked = (pub: PublicPart | null): pub is PublicPart & LinkedPart =>
  !!pub && typeof pub.accountId === 'string' && !!pub.record;

interface SecretPart {
  deviceId: string;
  signSecret: string;
  kemSecret: string;
  dataKeys: Record<string, string>;
  /** The account's recovery key RK (SYNC_PROTOCOLE § 17); absent before this device learned it. */
  recoveryKey?: string;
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
  /** Forgets this device's sync state and keys (sign-out, account deletion). The budget's owner stays. */
  forget(): Promise<void>;
  /** The user of the stored sync state: undefined if none is stored, null if saved before owners. */
  owner(): Promise<string | null | undefined>;
  /** States that the sync state belongs to this user from now on (written at every save). */
  claim(userId: string): Promise<void>;
  /** The Moni user the local budget belongs to; null when unknown (never linked, or data erased). */
  budgetOwner(): Promise<string | null>;
  /** The local budget belongs to this user from now on. */
  setBudgetOwner(userId: string): Promise<void>;
  /** Base of the merge waiting for the first sync after « Remplacer » (null: none). */
  adoptBase(): Promise<BudgetState | null>;
  setAdoptBase(base: BudgetState | null): Promise<void>;
} {
  let owner: string | null = null;

  async function readPublic(): Promise<PublicPart | null> {
    await repository.open();
    const json = await repository.readSyncState();
    return json ? (JSON.parse(json) as PublicPart) : null;
  }

  async function readDevice(): Promise<LinkedDevice | null> {
    await repository.open();
    const [json, secretJson] = await Promise.all([
      repository.readSyncState(),
      secureStorage.get(SECRETS_KEY),
    ]);
    if (!json || !secretJson) return null;
    const pub = JSON.parse(json) as PublicPart;
    if (!isLinked(pub)) return null;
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
      ...(secret.recoveryKey ? { recoveryKey: bin(secret.recoveryKey) } : {}),
    };
  }

  /**
   * Writes are queued one after the other, so that two of them never interleave (keychain, then database).
   */
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(write: () => Promise<T>): Promise<T> {
    const run = queue.then(write, write);
    queue = run.catch(() => undefined);
    return run;
  }

  /**
   * What a device learns never goes back: a write prepared from an older read (two operations at once)
   * keeps the longer log, every data key and the newest agreed version already stored.
   */
  async function withStored(device: LinkedDevice): Promise<LinkedDevice> {
    const stored = await readDevice();
    if (
      !stored ||
      !equalBytes(stored.accountId, device.accountId) ||
      !equalBytes(stored.record.deviceId, device.record.deviceId)
    ) {
      return device;
    }
    const longerLog =
      stored.log.length > device.log.length &&
      device.log.every((statement, i) => equalBytes(statement, stored.log[i]));
    const newerSynced =
      stored.synced && (!device.synced || stored.synced.number > device.synced.number);
    const log = longerLog ? stored.log : device.log;
    return {
      ...device,
      log,
      dataKeys: { ...stored.dataKeys, ...device.dataKeys },
      synced: newerSynced ? stored.synced : device.synced,
      ...recoveryKeyOf(device.recoveryKey, stored.recoveryKey, log),
    };
  }

  /**
   * The recovery key to keep: never forgotten by a write prepared before it was learned, and, when two
   * operations disagree (a recovery change meanwhile), the one the signed log has in force.
   */
  function recoveryKeyOf(
    mine: Uint8Array | undefined,
    stored: Uint8Array | undefined,
    log: Uint8Array[],
  ): { recoveryKey?: Uint8Array } {
    if (!mine || !stored || equalBytes(mine, stored)) {
      const key = mine ?? stored;
      return key ? { recoveryKey: key } : {};
    }
    const inForce = replayDeviceLog(log).recovery.signPublic;
    const key = [mine, stored].find(k => equalBytes(deriveRecoveryKeys(k).signPublic, inForce));
    return { recoveryKey: key ?? mine };
  }

  return {
    async owner() {
      const pub = await readPublic();
      return isLinked(pub) ? (pub.userId ?? null) : undefined;
    },

    claim: userId =>
      serial(async () => {
        owner = userId;
        const pub = await readPublic();
        if (isLinked(pub) && pub.userId !== userId) {
          await repository.writeSyncState(JSON.stringify({ ...pub, userId }));
        }
      }),

    async budgetOwner() {
      const pub = await readPublic();
      // Linked before budget owners were recorded: the budget is the sync state's user's.
      return pub?.budgetOwner ?? (isLinked(pub) ? (pub.userId ?? null) : null);
    },

    setBudgetOwner: userId =>
      serial(async () => {
        const pub = await readPublic();
        if (pub?.budgetOwner === userId) return;
        await repository.writeSyncState(
          JSON.stringify({ ...(pub ?? { version: 1 }), budgetOwner: userId }),
        );
      }),

    async adoptBase() {
      return (await readPublic())?.adoptBase ?? null;
    },

    setAdoptBase: base =>
      serial(async () => {
        const pub = await readPublic();
        if (!pub && !base) return;
        const { adoptBase: _old, ...rest } = pub ?? { version: 1 as const };
        await repository.writeSyncState(JSON.stringify(base ? { ...rest, adoptBase: base } : rest));
      }),

    loadDevice: readDevice,

    saveDevice: next =>
      serial(async () => {
        await repository.open();
        const device = await withStored(next);
        const previous = await readPublic();
        const previousOwner = owner ? null : (previous?.budgetOwner ?? null);
        const secret: SecretPart = {
          deviceId: b64(device.secrets.deviceId),
          signSecret: b64(device.secrets.signSecret),
          kemSecret: b64(device.secrets.kemSecret),
          dataKeys: Object.fromEntries(
            Object.entries(device.dataKeys).map(([epoch, key]) => [epoch, b64(key)]),
          ),
          ...(device.recoveryKey ? { recoveryKey: b64(device.recoveryKey) } : {}),
        };
        const pub: PublicPart = {
          version: 1,
          accountId: b64(device.accountId),
          // A linked device's budget is its user's.
          ...(owner ? { userId: owner, budgetOwner: owner } : {}),
          ...(!owner && previousOwner ? { budgetOwner: previousOwner } : {}),
          ...(previous?.adoptBase ? { adoptBase: previous.adoptBase } : {}),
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
      }),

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

    savePending: pending =>
      serial(async () => {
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
      }),

    forget: () =>
      serial(async () => {
        owner = null;
        const pub = await readPublic();
        const budgetOwner = pub?.budgetOwner ?? (isLinked(pub) ? pub.userId : undefined);
        await repository.writeSyncState(
          budgetOwner ? JSON.stringify({ version: 1, budgetOwner }) : null,
        );
        await secureStorage.remove(SECRETS_KEY);
        await secureStorage.remove(PENDING_KEY);
      }),
  };
}
