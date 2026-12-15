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
  /**
   * Last version both sides agreed on: base of the next three-way merge. Null right after pairing.
   * `epoch`: epoch of that version (absent in states saved before 14/12/2026: read as 1).
   */
  synced: { number: number; hash: Uint8Array; base: BudgetState; epoch?: number } | null;
  /**
   * The account's recovery key RK as this device last learned it (SYNC_PROTOCOLE § 17): created or typed
   * here, opened from the password seal, or from the block shared with the devices. Trusted only while the
   * keys derived from it are the recovery keys of the signed log. Absent on devices linked before
   * 15/12/2026 until they learn it.
   */
  recoveryKey?: Uint8Array;
}

/** A new device waiting to be added: by QR code (pairing) or by a request relayed by the server. */
export interface PendingPairing {
  record: DeviceRecord;
  secrets: DeviceSecrets;
  /** QR pairing secret, or the nonce of a device request (SYNC_PROTOCOLE § 16). */
  secret: Uint8Array;
  /** Device request: its id and, once received, the first answer (kept: the code must not change). */
  request?: {
    id: string;
    answer?: { accountId: string; approverId: string; approverNonce: Uint8Array };
  };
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
