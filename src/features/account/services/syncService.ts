/**
 * The account sync seen from the app:
 * - set-up after sign-in, without manual step: first device → the account is created (the local budget is
 *   version 1); new device of an email account → it joins with the password (sealed recovery key); otherwise
 *   a request to another device (6-digit code), the recovery code, or the QR code;
 * - the sync itself, which merges the server's budget into the local one;
 * - devices (list, revocation), recovery code renewal, password change, sign-out.
 *
 * The sync state belongs to one Moni user: signing out forgets it (the budget stays on the device), and a
 * state left by another user is never used.
 *
 * BETA: the encrypted format (format 1) is still a draft until its cryptographic review. Builds with
 * accounts are for the closed beta, with fictitious data only (docs/SYNC_PROTOTYPE.md).
 */
import { mergeStates } from '@/features/sync/domain/merge';
import { encodeId, ROUTES } from '@/features/sync/domain/api';
import {
  createSyncClient,
  DRAFT_PROTOCOL_ACK,
  SyncClientError,
  type DeviceInfo,
  type DeviceRequestProgress,
  type IncomingDeviceRequest,
  type SyncClient,
} from '@/features/sync/services/syncClient';
import { SyncApiError } from '@/features/sync/services/apiClient';
import { backendConfig } from '@/services/backend/config';
import { supabase } from '@/services/backend/supabase';
import { deleteAccountOnServer, syncTransport } from '@/services/backend/syncTransport';
import { budgetStore, repository } from '@/services/store/instance';
import type { BudgetState } from '@/types/domain';
import { todayOf } from '@/utils/dates';
import { signOut as closeSession, unlockWithPassword } from './authService';
import { hasAccountSyncEngine, requestAccountSync } from '../sync/accountSync';
import { deviceSyncStore } from './deviceSyncStore';
import { passwordSession } from './passwordSession';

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

async function signedInUser(): Promise<{ id: string; email: string } | null> {
  const { data } = await supabase().auth.getSession();
  const user = data.session?.user;
  return user ? { id: user.id, email: user.email ?? '' } : null;
}

/** Sync account of the signed-in user on the server (null: none yet). */
async function accountOnServer(): Promise<string | null> {
  const mine = await syncTransport({ method: 'GET', path: ROUTES.accountStatus });
  if (mine.status !== 200) throw new Error(`Sync server answered ${mine.status}.`);
  const accountId = (mine.body as { accountId?: unknown } | null)?.accountId;
  return typeof accountId === 'string' ? accountId : null;
}

/**
 * The stored sync state must be the signed-in user's. A state saved before owners were recorded is kept only
 * if it points to this user's account; anything else is forgotten (the local budget stays).
 */
async function ensureOwner(userId: string): Promise<void> {
  const owner = await store.owner();
  if (owner === userId) {
    await store.claim(userId);
    return;
  }
  if (owner === null) {
    const device = await store.loadDevice();
    const mine = device ? await accountOnServer() : null;
    if (device && mine === encodeId(device.accountId)) {
      await store.claim(userId);
      return;
    }
  }
  if (owner !== undefined) await forgetThisDevice();
  await store.claim(userId);
}

export type SyncStatus =
  { linked: false; accountOnServer: boolean } | { linked: true; devices: number };

export async function syncStatus(): Promise<SyncStatus> {
  const user = await signedInUser();
  if (user) await ensureOwner(user.id);
  const status = await sync().status();
  if (status.linked) return { linked: true, devices: status.devices.length };
  // Not linked here: does the signed-in user already have a sync account (another device)?
  return { linked: false, accountOnServer: (await accountOnServer()) !== null };
}

/** Where the set-up after sign-in ended. `recoveryCode`: a new code, to show once. */
export type SyncSetup =
  | { kind: 'ready'; recoveryCode?: string }
  /** The account exists on another device and this one could not join on its own. */
  | { kind: 'needs-device'; passwordAccount: boolean; passwordKnown: boolean };

/**
 * Called once signed in (and again by the account screen): links this device without any action when it
 * can. Never asks anything; the account screen shows what is left to do.
 */
export async function setUpSync(): Promise<SyncSetup> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  await ensureOwner(user.id);
  const keys = passwordSession.keysFor(user.email);
  const passwordAccount = keys !== null || (await isPasswordAccount());

  if (await store.loadDevice()) {
    // Email account: make sure a new device can join with the password (older account, reset password).
    const renewed = keys ? await sync().ensureRecoverySeal(keys.wrapKey) : null;
    if (renewed) await syncAfterChange();
    return renewed ? { kind: 'ready', recoveryCode: renewed.recoveryCode } : { kind: 'ready' };
  }

  if ((await accountOnServer()) === null) {
    // First device: the local budget becomes version 1 (nothing is lost).
    await budgetStore.flush();
    const state = budgetStore.getSnapshot().state;
    if (!state) throw new Error('Budget not loaded.');
    try {
      const { recoveryCode } = await sync().createAccount(
        state,
        keys ? { sealWith: keys.wrapKey } : {},
      );
      return { kind: 'ready', recoveryCode };
    } catch (error) {
      // Another device of the same user created the account meanwhile: join it instead.
      if (!(error instanceof SyncApiError && error.status === 409)) throw error;
    }
  }

  if (keys && (await sync().joinWithPassword(keys.wrapKey)) === 'joined') {
    await syncAfterChange();
    return { kind: 'ready' };
  }
  return { kind: 'needs-device', passwordAccount, passwordKnown: keys !== null };
}

async function isPasswordAccount(): Promise<boolean> {
  const { data } = await supabase().auth.getSession();
  const meta = data.session?.user.app_metadata;
  const providers = (meta?.providers as string[] | undefined) ?? [meta?.provider as string];
  return providers.includes('email');
}

/** After joining another way: seals the recovery key for the password when it is known. */
async function afterJoin(): Promise<{ recoveryCode?: string }> {
  await syncAfterChange();
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  if (!keys) return {};
  const renewed = await sync().ensureRecoverySeal(keys.wrapKey);
  if (renewed) await syncAfterChange();
  return renewed ? { recoveryCode: renewed.recoveryCode } : {};
}

/** First device, by hand (kept for compatibility): the current budget becomes the first version. */
export async function enableSync(): Promise<{ recoveryCode: string }> {
  const result = await setUpSync();
  if (result.kind !== 'ready' || !result.recoveryCode) {
    throw new Error('The sync is already set up on this account.');
  }
  return { recoveryCode: result.recoveryCode };
}

/** New device with the recovery code; the password, when known, seals it again for the next devices. */
export async function restoreWithCode(code: string): Promise<{ recoveryCode?: string }> {
  const user = await signedInUser();
  if (user) await ensureOwner(user.id);
  const keys = user ? passwordSession.keysFor(user.email) : null;
  await sync().restoreWithRecoveryCode(code, keys ? { sealWith: keys.wrapKey } : {});
  await syncAfterChange();
  return {};
}

/** New device of an email account after a restart: the password typed again (keys in memory). */
export async function joinWithPassword(): Promise<'joined' | 'not-possible'> {
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  if (!user || !keys) return 'not-possible';
  await ensureOwner(user.id);
  if ((await sync().joinWithPassword(keys.wrapKey)) !== 'joined') return 'not-possible';
  await syncAfterChange();
  return 'joined';
}

/* ---------- new device: request to another device (6-digit code) ---------- */

export async function requestDevice(): Promise<void> {
  const user = await signedInUser();
  if (user) await ensureOwner(user.id);
  await sync().requestDevice();
}

export async function checkDeviceRequest(): Promise<
  DeviceRequestProgress | { state: 'paired'; recoveryCode?: string }
> {
  const progress = await sync().checkDeviceRequest();
  if (progress.state !== 'paired') return progress;
  return { state: 'paired', ...(await afterJoin()) };
}

export const cancelDeviceRequest = () => sync().cancelDeviceRequest();

/* ---------- device already in the account ---------- */

/** Open requests from new devices; empty when this device is not linked or offline. */
export async function incomingDeviceRequests(): Promise<IncomingDeviceRequest[]> {
  if (!(await store.loadDevice())) return [];
  return sync().deviceRequests();
}

export const approveDeviceRequest = (id: string) => sync().approveDeviceRequest(id);
export const declineDeviceRequest = (id: string) => sync().declineDeviceRequest(id);

/** New device: the QR code to show to a device already in the account (advanced). */
export const createPairingOffer = () => sync().createPairingOffer();
/** New device: "paired" once the other device approved. */
export async function completePairing(): Promise<'paired' | 'waiting'> {
  const result = await sync().completePairing();
  if (result === 'paired') await afterJoin();
  return result;
}
/** Device already in the account: adds the device whose QR code was scanned. */
export const approvePairing = (offer: string) => sync().approvePairing(offer);

/* ---------- devices and keys (Security page) ---------- */

/** Devices of the account (refreshed from the server, or the local copy when offline). */
export async function listDevices(): Promise<DeviceInfo[]> {
  if (!(await store.loadDevice())) return [];
  try {
    return await sync().devices();
  } catch (error) {
    if (error instanceof SyncClientError) throw error;
    return sync().devices({ offline: true });
  }
}

/** Revokes a device, then writes the budget with the new key at once. */
export async function revokeDevice(deviceId: string): Promise<void> {
  await sync().revokeDevice(deviceId);
  await syncAfterChange();
}

/**
 * New recovery code (the old one stops working). Email accounts give their password: the new key is
 * sealed with it, so that new devices still join with the password alone.
 */
export async function renewRecoveryCode(password?: string): Promise<{ recoveryCode: string }> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  const keys = password ? await unlockWithPassword(user.email, password) : null;
  const result = await sync().changeRecovery(keys ? { sealWith: keys.wrapKey } : {});
  await syncAfterChange();
  return result;
}

/**
 * After a password change: the recovery key sealed again with the new password. Returns a new recovery
 * code only when the old seal could not be opened (then the key itself was replaced).
 */
export async function resealAfterPasswordChange(
  oldWrapKey: Uint8Array,
  newWrapKey: Uint8Array,
): Promise<{ recoveryCode?: string }> {
  if (!(await store.loadDevice())) return {};
  const result = await sync().resealRecovery(oldWrapKey, newWrapKey);
  if (result) await syncAfterChange();
  return result ?? {};
}

export interface SyncOutcome {
  conflicts: number;
  downloaded: boolean;
  uploaded: boolean;
}

let running: Promise<SyncOutcome | null> | null = null;

/**
 * After an account change (device linked, revoked, recovery renewed): syncs through the automatic sync when it
 * runs, so that its state (SyncIndicator) stays right and two syncs never overlap; directly otherwise (tests).
 */
async function syncAfterChange(): Promise<void> {
  if (hasAccountSyncEngine()) await requestAccountSync();
  else await syncNow().catch(() => null);
}

/**
 * Downloads, merges with the local budget and uploads. The merged budget replaces the local one only when
 * it differs. Null when this device is not linked. Concurrent calls share one run.
 *
 * Changes made while the request was in flight are never lost: the result is merged again with the
 * current budget (the user's newer change wins), and the next sync uploads it.
 */
export function syncNow(): Promise<SyncOutcome | null> {
  if (running) return running;
  running = (async () => {
    try {
      // Signed out: nothing to sync. Signed in: never with another user's sync state.
      const user = await signedInUser();
      if (!user) return null;
      await ensureOwner(user.id);
      if (!(await store.loadDevice())) return null;
      await budgetStore.flush();
      const local: BudgetState | null = budgetStore.getSnapshot().state;
      const result = await sync().sync(local, todayOf());
      await budgetStore.flush();
      const current = budgetStore.getSnapshot().state;
      let next = result.state;
      if (current && current !== local) {
        next = mergeStates(local, current, result.state, { prefer: 'local' }).state;
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await budgetStore.replaceAll(next);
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
  await forgetThisDevice();
}

/** Forgets the link on this device only (after a revocation, or before signing in as someone else). */
export async function forgetThisDevice(): Promise<void> {
  await store.forget();
  client = null;
}

const LEAVE_TIMEOUT_MS = 5000;

/**
 * Sign-out: this device leaves the account when it can (it revokes itself, best effort, a few seconds at
 * most), then its sync state and keys are forgotten and the session is closed. The budget stays here.
 */
export async function signOutAndForget(): Promise<void> {
  if (await store.loadDevice()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leaving = sync()
      .leave()
      .catch(() => undefined);
    await Promise.race([
      leaving,
      new Promise(resolve => (timer = setTimeout(resolve, LEAVE_TIMEOUT_MS))),
    ]);
    clearTimeout(timer);
  }
  await forgetThisDevice();
  await closeSession();
}
