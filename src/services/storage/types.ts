import type { Category, Goal, Rule, SavingsAccount, Settings, Tx } from '@/types/domain';

/**
 * Single storage interface used by the whole app (repository pattern).
 * Implementations: SQLite on iOS/Android (repository.native.ts), IndexedDB on the web (repository.web.ts).
 *
 * Contract:
 *  - `open()` creates or migrates the schema; it throws `NewerStorageError` when the data was written by a newer app.
 *  - Every write is atomic (one transaction): a crash never leaves half-written data.
 *  - Nothing is ever deleted implicitly; only `clearAll()` erases user data.
 */
export interface BudgetRepository {
  open(): Promise<void>;
  /** Raw stored data, to be validated by the caller; null when nothing was ever saved. */
  read(): Promise<unknown>;
  /** Applies the differences between two states in one transaction. */
  write(changes: ChangeSet): Promise<void>;
  /** Last known-good copies of the data, newest first (recovery). */
  readSnapshots(): Promise<string[]>;
  /** Stores a known-good copy and keeps only the `keep` newest ones. */
  writeSnapshot(json: string, keep: number): Promise<void>;
  /**
   * Public part of the account sync state (device log, last agreed version), as JSON; null when this device
   * is not linked. The device's secret keys are never here: they live in the system keychain.
   */
  readSyncState(): Promise<string | null>;
  writeSyncState(json: string | null): Promise<void>;
  /**
   * Copies of the budget kept apart each time it is replaced by a Moni account's (« Remplacer », « Commencer
   * avec un budget vide »), newest first. Outside the snapshot ring: never pruned, never overwritten; only
   * the user deletes them (or "Erase all my data").
   */
  listSafetyCopies(): Promise<StoredSafetyCopy[]>;
  /** Adds a copy (never replaces another one). Returns its id. */
  addSafetyCopy(data: string, owner: string | null): Promise<number>;
  deleteSafetyCopy(id: number): Promise<void>;
  /** Erases every user data, snapshots and safety copies included ("Erase all my data"). */
  clearAll(): Promise<void>;
  /** Asks the platform to keep the data (web: persistent storage). Best effort. */
  requestPersistence(): Promise<boolean>;
}

export interface StoredSafetyCopy {
  id: number;
  /** ISO date and time. */
  createdAt: string;
  /** Moni user the replaced budget belonged to, when known (null: made without an account). */
  owner: string | null;
  data: string;
}

export class NewerStorageError extends Error {
  constructor() {
    super(
      "Les données de cet appareil ont été enregistrées par une version plus récente de Moni : mets l'application à jour.",
    );
    this.name = 'NewerStorageError';
  }
}

export interface Positioned<T> {
  item: T;
  position: number;
}

export interface CollectionChanges<T> {
  upsert: Positioned<T>[];
  remove: string[];
}

/** Differences between two states, computed once and applied by each backend. */
export interface ChangeSet {
  /** true: erase every collection before applying (first write, import, recovery). */
  reset: boolean;
  categories: CollectionChanges<Category>;
  rules: CollectionChanges<Rule>;
  txs: CollectionChanges<Tx>;
  savings: CollectionChanges<SavingsAccount>;
  goals: CollectionChanges<Goal>;
  marks: { set: [string, boolean][]; remove: string[] };
  paid: { set: string[]; remove: string[] };
  settings: Settings | null;
  schemaVersion: number;
}
