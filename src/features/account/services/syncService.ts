/**
 * The account sync seen from the app: activation (first device), restoration (recovery code), pairing by
 * QR code, and the sync itself, which merges the server's budget into the local one.
 *
 * BETA: the encrypted format (format 1) is still a draft until its cryptographic review. Builds with
 * accounts are for the closed beta, with fictitious data only (docs/SYNC_PROTOTYPE.md).
 */
import { ROUTES } from '@/features/sync/domain/api';
import {
  createSyncClient,
  DRAFT_PROTOCOL_ACK,
  type SyncClient,
} from '@/features/sync/services/syncClient';
import { backendConfig } from '@/services/backend/config';
import { deleteAccountOnServer, syncTransport } from '@/services/backend/syncTransport';
import { budgetStore, repository } from '@/services/store/instance';
import type { BudgetState } from '@/types/domain';
import { todayOf } from '@/utils/dates';
import { deviceSyncStore } from './deviceSyncStore';

const store = deviceSyncStore(repository);
let client: SyncClient | null = null;

function sync(): SyncClient {
  if (client) return client;
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
  client = createSyncClient({
    transport: syncTransport,
    store,
    serverId: backendConfig.syncServerId,
    random,
    now: Date.now,
    acknowledge: DRAFT_PROTOCOL_ACK,
  });
  return client;
}

export type SyncStatus =
  { linked: false; accountOnServer: boolean } | { linked: true; devices: number };

export async function syncStatus(): Promise<SyncStatus> {
  const status = await sync().status();
  if (status.linked) return { linked: true, devices: status.devices.length };
  // Not linked here: does the signed-in user already have a sync account (another device)?
  const mine = await syncTransport({ method: 'GET', path: ROUTES.accountStatus });
  if (mine.status !== 200) throw new Error(`Sync server answered ${mine.status}.`);
  const accountId = (mine.body as { accountId?: unknown } | null)?.accountId;
  return { linked: false, accountOnServer: typeof accountId === 'string' };
}

/** First device: the current budget becomes the account's first version. The code is shown once. */
export async function enableSync(): Promise<{ recoveryCode: string }> {
  const state = budgetStore.getSnapshot().state;
  if (!state) throw new Error('Budget not loaded.');
  const { recoveryCode } = await sync().createAccount(state);
  return { recoveryCode };
}

export async function restoreWithCode(code: string): Promise<void> {
  await sync().restoreWithRecoveryCode(code);
  await syncNow();
}

/** New device: the QR code to show to a device already in the account. */
export const createPairingOffer = () => sync().createPairingOffer();
/** New device: "paired" once the other device approved. */
export async function completePairing(): Promise<'paired' | 'waiting'> {
  const result = await sync().completePairing();
  if (result === 'paired') await syncNow();
  return result;
}
/** Device already in the account: adds the device whose QR code was scanned. */
export const approvePairing = (offer: string) => sync().approvePairing(offer);

export interface SyncOutcome {
  conflicts: number;
  downloaded: boolean;
  uploaded: boolean;
}

let running: Promise<SyncOutcome | null> | null = null;

/**
 * Downloads, merges with the local budget and uploads. The merged budget replaces the local one only when
 * it differs. Null when this device is not linked. Concurrent calls share one run.
 */
export function syncNow(): Promise<SyncOutcome | null> {
  if (running) return running;
  running = (async () => {
    try {
      if (!(await store.loadDevice())) return null;
      await budgetStore.flush();
      const local: BudgetState | null = budgetStore.getSnapshot().state;
      const result = await sync().sync(local, todayOf());
      if (result.downloaded && JSON.stringify(result.state) !== JSON.stringify(local)) {
        await budgetStore.replaceAll(result.state);
      }
      return {
        conflicts: result.conflicts.length,
        downloaded: result.downloaded,
        uploaded: result.uploaded,
      };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Deletes the account and all its sync data on the server, then this device's keys. Irreversible. */
export async function deleteAccount(): Promise<void> {
  await deleteAccountOnServer();
  await store.forget();
  client = null;
}

/** Forgets the link on this device only (after a revocation, or before signing in as someone else). */
export async function forgetThisDevice(): Promise<void> {
  await store.forget();
  client = null;
}
