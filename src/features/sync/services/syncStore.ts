/**
 * What a device keeps to take part in the sync. In the app this will be split between the system keychain
 * (secrets, data keys) and the repository (last agreed state); the prototype keeps it in memory.
 */
import type { DeviceRecord, DeviceSecrets } from '../domain/crypto/deviceKeys';
import type { BudgetState } from '@/types/domain';

export interface LinkedDevice {
  accountId: Uint8Array;
  record: DeviceRecord;
  secrets: DeviceSecrets;
  /** Every statement this device accepted, in order: a server cannot rewrite them later. */
  log: Uint8Array[];
  /** Data key of each epoch this device can read. */
  dataKeys: Record<number, Uint8Array>;
  /** Last version both sides agreed on: base of the next three-way merge. Null right after pairing. */
  synced: { number: number; hash: Uint8Array; base: BudgetState } | null;
}

export interface PendingPairing {
  record: DeviceRecord;
  secrets: DeviceSecrets;
  secret: Uint8Array;
}

export interface SyncStore {
  loadDevice(): Promise<LinkedDevice | null>;
  saveDevice(device: LinkedDevice): Promise<void>;
  loadPending(): Promise<PendingPairing | null>;
  savePending(pending: PendingPairing | null): Promise<void>;
}

/** In-memory store, for tests and the local demo. */
export function memorySyncStore(): SyncStore {
  let device: LinkedDevice | null = null;
  let pending: PendingPairing | null = null;
  return {
    loadDevice: async () => device,
    saveDevice: async value => {
      device = value;
    },
    loadPending: async () => pending,
    savePending: async value => {
      pending = value;
    },
  };
}
