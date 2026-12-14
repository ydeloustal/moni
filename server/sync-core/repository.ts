/**
 * Storage behind the sync server. The handler (handler.ts) holds every rule; a repository only stores and
 * returns opaque bytes, with two atomic checks (log head, version head) so that two devices writing at once
 * cannot both win. Implementations: memoryRepository.ts (dev server, tests) and the Postgres one of the
 * Supabase Edge Function (supabase/functions/sync).
 */
import type { DeviceLogState } from '@/features/sync/domain/crypto/deviceLog';

export interface StoredHead {
  number: number;
  hash: Uint8Array;
}

/** Everything the handler needs about one account, except the versions themselves. */
export interface AccountSnapshot {
  /** Hex account id. */
  id: string;
  /** Owner (Supabase user id), or null on the local dev server, which has no users. */
  userId: string | null;
  log: Uint8Array[];
  wraps: Uint8Array[];
  /** Pairing confirmations, by hex device id. */
  confirmations: Map<string, Uint8Array>;
  head: StoredHead;
  /** State of `log` when the repository keeps it; otherwise the handler replays the log. */
  logState?: DeviceLogState;
}

export interface NewAccount {
  account: AccountSnapshot;
  logState: DeviceLogState;
  firstDevice: string;
  version: Uint8Array;
}

export interface LogAppend {
  statements: Uint8Array[];
  wraps: Uint8Array[];
  confirmations: Map<string, Uint8Array>;
  /** Hex ids of the devices these statements add (they now belong to the account). */
  newDevices: string[];
  /** State after the append, already replayed and checked by the handler. */
  logState: DeviceLogState;
}

export interface StoredChallenge {
  deviceId: string;
  accountId: string;
  expiresAt: number;
}

export interface StoredSession {
  accountId: string;
  deviceId: string;
  expiresAt: number;
}

export interface SyncRepository {
  getAccount(id: string): Promise<AccountSnapshot | null>;
  accountIdForDevice(deviceId: string): Promise<string | null>;
  accountIdForUser(userId: string): Promise<string | null>;
  /** 'conflict' when the account, its first device or (with a user) the user's account already exists. */
  createAccount(input: NewAccount): Promise<'created' | 'conflict'>;
  /** False, with nothing written, when the log head is no longer `expectedSeq`. */
  appendLog(accountId: string, expectedSeq: number, change: LogAppend): Promise<boolean>;
  /** False, with nothing written, when the version head is no longer `expectedNumber`. */
  putVersion(
    accountId: string,
    expectedNumber: number,
    version: { number: number; hash: Uint8Array; bytes: Uint8Array },
    versionsKept: number,
  ): Promise<boolean>;
  getVersion(accountId: string, number: number): Promise<Uint8Array | null>;
  saveChallenge(key: string, challenge: StoredChallenge): Promise<void>;
  /** Returns and deletes the challenge: single use, success or not. */
  takeChallenge(key: string): Promise<StoredChallenge | null>;
  /** Sessions are stored under a hash of the token, never the token itself. */
  saveSession(key: string, session: StoredSession): Promise<void>;
  getSession(key: string): Promise<StoredSession | null>;
  deleteSession(key: string): Promise<void>;
}
