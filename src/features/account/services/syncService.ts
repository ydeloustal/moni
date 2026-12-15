/**
 * The account sync seen from the app:
 * - set-up after sign-in, without manual step: first device → the account is created (the local budget is
 *   version 1); new device of an email account → it joins with the password (sealed recovery key); otherwise
 *   the recovery code, or as a last resort a request to another device (6-digit code);
 * - the sync itself, which merges the server's budget into the local one;
 * - devices (list, revocation), recovery code renewal, password change, sign-out;
 * - the account's recovery key kept by every linked device (SYNC_PROTOCOLE § 17): learned or put back at
 *   set-up, replaced once for devices linked before it when every lock can be redone, replaced at each
 *   revocation, and shown again on request (« Voir mon kit de secours »).
 *
 * The sync state belongs to one Moni user: signing out forgets it (the budget stays on the device), and a
 * state left by another user is never used. The local budget has an owner too (deviceSyncStore): it never
 * goes into an account without its owner, or the user's explicit choice (merge, replace, cancel).
 *
 * BETA: the encrypted format (format 1) is still a draft until its cryptographic review. Builds with
 * accounts are for the closed beta, with fictitious data only (docs/SYNC_PROTOTYPE.md).
 */
import { emptyState } from '@/features/budget/domain/state';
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
import type { SyncStore } from '@/features/sync/services/syncStore';
import { saveSafetyCopy } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import type { BudgetState } from '@/types/domain';
import { todayOf } from '@/utils/dates';
import { confirmPassword, signOut as closeSession, unlockWithPassword } from './authService';
import { hasAccountSyncEngine, requestAccountSync } from '../sync/accountSync';
import { markAppliedBySync } from '../sync/syncOrigin';
import { deviceSyncStore } from './deviceSyncStore';
import { markKitNoted } from './kitReminder';
import { passwordSession } from './passwordSession';

const store = deviceSyncStore(repository);
let client: SyncClient | null = null;

/**
 * The store as one sync client sees it. Closed when this device's sync state is forgotten: a client still
 * running (a sign-out's `leave()` finishing in the background) can no longer read or write anything.
 */
let fence = { open: true };
function fenced(gate: { open: boolean }): SyncStore {
  return {
    loadDevice: async () => (gate.open ? store.loadDevice() : null),
    saveDevice: async device => {
      if (gate.open) await store.saveDevice(device);
    },
    loadPending: async () => (gate.open ? store.loadPending() : null),
    savePending: async pending => {
      if (gate.open) await store.savePending(pending);
    },
  };
}

function sync(): SyncClient {
  if (client) return client;
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));
  client = createSyncClient({
    transport: syncTransport,
    store: fenced(fence),
    serverId: backendConfig.syncServerId,
    random,
    now: Date.now,
    acknowledge: DRAFT_PROTOCOL_ACK,
  });
  return client;
}

async function signedInUser(): Promise<{ id: string; email: string } | null> {
  const { data, error } = await supabase().auth.getSession();
  // Token refresh failed for lack of network or by timeout (fetchWithTimeout): retried later, not a sign-out.
  if (error?.name === 'AuthRetryableFetchError') throw error;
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
  /** `renewed`: the code replaced an older one (device linked before 15/12/2026, § 17). */
  | { kind: 'ready'; recoveryCode?: string; renewed?: boolean }
  /** The account exists on another device and this one could not join on its own. */
  | { kind: 'needs-device'; passwordAccount: boolean; passwordKnown: boolean }
  /**
   * The budget on this device may not be this user's: nothing is sent before the user chooses.
   * `other-user`: it belongs to another Moni user who used this device. `unknown-owner`: nobody is recorded
   * for it (made without an account, or by a version from before owners were recorded).
   */
  | { kind: 'needs-choice'; reason: BudgetQuestion; accountExists: boolean };

export type BudgetQuestion = 'other-user' | 'unknown-owner';

/**
 * Answer to `needs-choice`. `merge`: this budget goes into the account (merged with the account's budget,
 * or its first version when there is none). `replace`: a dedicated safety copy of this budget is kept on the
 * device (Réglages → Mes données can restore it), then the account's budget (or an empty one) replaces it.
 * (Cancel = sign out.)
 */
export type BudgetChoice = 'merge' | 'replace';

/** Nothing typed in: no operation, savings, goal, recurring rule nor mark. */
export function isEmptyBudget(state: BudgetState): boolean {
  return (
    state.txs.length === 0 &&
    state.rules.length === 0 &&
    state.savings.length === 0 &&
    state.goals.length === 0 &&
    Object.keys(state.marks).length === 0 &&
    Object.keys(state.paid).length === 0
  );
}

async function localBudget(): Promise<BudgetState> {
  await budgetStore.flush();
  const state = budgetStore.getSnapshot().state;
  if (!state) throw new Error('Budget not loaded.');
  return state;
}

/**
 * Whether the local budget may go into this user's account without asking (null) or not (the reason).
 * Automatic only for an empty budget or a budget already this user's: a budget with no recorded owner (made
 * without an account, or on a device from before owners were recorded) is asked about too.
 */
async function budgetQuestion(userId: string): Promise<BudgetQuestion | null> {
  if (isEmptyBudget(await localBudget())) return null;
  const owner = await store.budgetOwner();
  if (owner === userId) return null;
  return owner === null ? 'unknown-owner' : 'other-user';
}

/**
 * Choice "replace": a safety copy of the local budget is added (one per replacement), then an empty budget
 * is written in its place and kept in the device's sync state (`adoptBase`, survives a restart). The first
 * sync takes the account's budget and merges, with this empty budget as the common base, what was typed
 * since: nothing typed in between is lost, nothing of the replaced budget comes back.
 */
async function replaceLocalBudget(): Promise<void> {
  const state = await localBudget();
  // Safety copy first, kept apart from the snapshot ring until the user restores or deletes it.
  await saveSafetyCopy(repository, state, await store.budgetOwner());
  const empty = emptyState(todayOf());
  await store.setAdoptBase(empty);
  await budgetStore.replaceAll(empty);
}

/**
 * Called once signed in (and again by the account screen): links this device without any action when it
 * can. Asks only when the local budget may belong to someone else (`needs-choice`); `choice` is the
 * user's answer. Never sends the budget before that.
 */
export async function setUpSync(choice?: BudgetChoice): Promise<SyncSetup> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  await ensureOwner(user.id);
  const keys = passwordSession.keysFor(user.email);
  const passwordAccount = keys !== null || (await isPasswordAccount());

  if (await store.loadDevice()) {
    await store.setBudgetOwner(user.id);
    // The recovery key and its locks (password seal, block shared with the devices); a device linked
    // before 15/12/2026 replaces the key once when every lock can be redone: the new kit is offered.
    const renewed = await settleRecoveryKey(keys?.wrapKey, passwordAccount, true);
    return renewed ? { kind: 'ready', recoveryCode: renewed, renewed: true } : { kind: 'ready' };
  }

  const accountExists = (await accountOnServer()) !== null;
  if (choice === 'replace') await replaceLocalBudget();
  else if (!choice) {
    const reason = await budgetQuestion(user.id);
    if (reason) return { kind: 'needs-choice', reason, accountExists };
  }
  // From here the local budget is this user's (theirs already, empty, or by their choice).
  await store.setBudgetOwner(user.id);

  if (!accountExists) {
    // First device: the local budget becomes version 1 (nothing is lost).
    const state = await localBudget();
    try {
      const { recoveryCode } = await sync().createAccount(
        state,
        keys ? { sealWith: keys.wrapKey } : {},
      );
      // Version 1 is the local budget itself: nothing left to adopt.
      await store.setAdoptBase(null);
      await markKitNoted(false);
      return { kind: 'ready', recoveryCode };
    } catch (error) {
      // Another device of the same user created the account meanwhile: join it instead.
      if (!(error instanceof SyncApiError && error.status === 409)) throw error;
    }
  }

  if (keys && (await sync().joinWithPassword(keys.wrapKey)) === 'joined') {
    syncAfterChange();
    return { kind: 'ready' };
  }
  return { kind: 'needs-device', passwordAccount, passwordKnown: keys !== null };
}

/**
 * Before any other way of joining (recovery code, request, QR): the local budget must be this user's,
 * which setUpSync settles (automatically or by the user's choice). Never merges someone else's budget.
 */
async function assertBudgetSettled(userId: string): Promise<void> {
  if (isEmptyBudget(await localBudget())) return;
  if ((await store.budgetOwner()) !== userId) {
    throw new Error('The local budget has not been settled for this user (setUpSync).');
  }
}

async function isPasswordAccount(): Promise<boolean> {
  const { data } = await supabase().auth.getSession();
  const meta = data.session?.user.app_metadata;
  const providers = (meta?.providers as string[] | undefined) ?? [meta?.provider as string];
  return providers.includes('email');
}

/** After joining another way: learns the recovery key, and seals it for the password when it is known. */
async function afterJoin(): Promise<{ recoveryCode?: string }> {
  syncAfterChange();
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  const renewed = await settleRecoveryKey(
    keys?.wrapKey,
    keys !== null || (await isPasswordAccount()),
    true,
  );
  return renewed ? { recoveryCode: renewed } : {};
}

/** Set once this run has made sure of the recovery key (background check, see syncNow). */
let recoveryKeySettled = false;

/**
 * Best effort (offline, older server: tried again at the next set-up): this device learns the recovery
 * key or puts its locks back; with `mayRotate`, a device that cannot learn it replaces it once (only when
 * every lock can be redone). Returns the new recovery code when it changed, to offer once.
 */
async function settleRecoveryKey(
  wrapKey: Uint8Array | undefined,
  passwordAccount: boolean,
  mayRotate: boolean,
): Promise<string | null> {
  try {
    const outcome = await sync().ensureRecoveryKey({ wrapKey, passwordAccount, mayRotate });
    if (outcome.state === 'ok' || outcome.state === 'rotated') recoveryKeySettled = true;
    if (outcome.state !== 'rotated') return null;
    syncAfterChange();
    await markKitNoted(false);
    return outcome.recoveryCode;
  } catch {
    return null;
  }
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
  if (!user) throw new Error('Signed out.');
  await ensureOwner(user.id);
  await assertBudgetSettled(user.id);
  const keys = passwordSession.keysFor(user.email);
  await sync().restoreWithRecoveryCode(code, keys ? { sealWith: keys.wrapKey } : {});
  syncAfterChange();
  return {};
}

/** New device of an email account after a restart: the password typed again (keys in memory). */
export async function joinWithPassword(): Promise<'joined' | 'not-possible'> {
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  if (!user || !keys) return 'not-possible';
  await ensureOwner(user.id);
  await assertBudgetSettled(user.id);
  if ((await sync().joinWithPassword(keys.wrapKey)) !== 'joined') return 'not-possible';
  syncAfterChange();
  return 'joined';
}

/* ---------- new device: request to another device (6-digit code) ---------- */

export async function requestDevice(): Promise<void> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  await ensureOwner(user.id);
  await assertBudgetSettled(user.id);
  await sync().requestDevice();
}

export async function checkDeviceRequest(): Promise<
  DeviceRequestProgress | { state: 'paired'; recoveryCode?: string }
> {
  const progress = await sync().checkDeviceRequest();
  if (progress.state !== 'paired') return progress;
  return { state: 'paired', ...(await afterJoin()) };
}

/**
 * 'paired': approved meanwhile, this device is already in the account (it keeps its keys). 'approving': the
 * other device is adding it right now; the request can no longer be cancelled.
 */
export async function cancelDeviceRequest(): Promise<'cancelled' | 'paired' | 'approving'> {
  const result = await sync().cancelDeviceRequest();
  if (result === 'paired') await afterJoin();
  return result;
}

/* ---------- device already in the account ---------- */

/** Open requests from new devices; empty when this device is not linked or offline. */
export async function incomingDeviceRequests(): Promise<IncomingDeviceRequest[]> {
  if (!(await store.loadDevice())) return [];
  return sync().deviceRequests();
}

export const approveDeviceRequest = (id: string) => sync().approveDeviceRequest(id);
export const declineDeviceRequest = (id: string) => sync().declineDeviceRequest(id);

/*
 * QR pairing (SYNC_PROTOCOLE § 9.2): no longer used by any screen since 15/12/2026, the QR code is for the
 * no-account mode only (docs/ARCHITECTURE_CLES_COMPTE.md § 4.4). Kept, tested, for one version, then removed.
 */

/** New device: the QR code to show to a device already in the account. Unused by the UI. */
export async function createPairingOffer(): Promise<string> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  await ensureOwner(user.id);
  await assertBudgetSettled(user.id);
  return sync().createPairingOffer();
}
/** New device: "paired" once the other device approved. Unused by the UI (QR pairing). */
export async function completePairing(): Promise<'paired' | 'waiting'> {
  const result = await sync().completePairing();
  if (result === 'paired') await afterJoin();
  return result;
}
/** Device already in the account: adds the device whose QR code was scanned. Unused by the UI. */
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

/**
 * Revokes a device, then writes the budget with the new key at once. The removed device knew the recovery
 * key: it is replaced in the same operation. Never blocked by the password (E1): with it (email account),
 * the new key is sealed for the password sign-in at once; without it, the password seal is deleted and put
 * back automatically the next time the password is typed (setUpSync → ensureRecoveryKey). The screen
 * confirms first (password or app unlock). Returns the new recovery code, to offer.
 */
export async function revokeDevice(
  deviceId: string,
  password?: string,
): Promise<{ recoveryCode: string }> {
  const user = await signedInUser();
  if (!user) throw new Error('Signed out.');
  const sealWith = password ? (await unlockWithPassword(user.email, password)).wrapKey : undefined;
  const result = await sync().revokeDevice(deviceId, sealWith ? { sealWith } : {});
  syncAfterChange();
  await markKitNoted(false);
  return result;
}

/**
 * After « Mot de passe oublié » from Security (still signed in): the new password puts the password seal
 * back (same recovery key when this device knows it). Returns a new recovery code only if it had to change.
 */
export async function repairPasswordLock(): Promise<{ recoveryCode?: string }> {
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  if (!keys || !(await store.loadDevice())) return {};
  const outcome = await sync().ensureRecoveryKey({
    wrapKey: keys.wrapKey,
    passwordAccount: true,
    mayRotate: true,
  });
  if (outcome.state !== 'rotated') return {};
  syncAfterChange();
  await markKitNoted(false);
  return { recoveryCode: outcome.recoveryCode };
}

/**
 * « Voir mon kit de secours » (after the confirmation asked by the screen): the recovery code in force,
 * from the key this device keeps. Offline: what this device knows. Null when it does not know the key yet.
 */
export async function recoveryKit(): Promise<string | null> {
  if (!(await store.loadDevice())) return null;
  let code = await sync()
    .recoveryCode()
    .catch(error => {
      if (error instanceof SyncClientError) throw error;
      return sync().recoveryCode({ offline: true });
    });
  if (code) return code;
  // Not known here yet: learned from the block shared with the devices, or the password seal.
  const user = await signedInUser();
  const keys = user ? passwordSession.keysFor(user.email) : null;
  await settleRecoveryKey(keys?.wrapKey, await isPasswordAccount(), false);
  code = await sync().recoveryCode({ offline: true });
  return code;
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
  syncAfterChange();
  await markKitNoted(false);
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
  if (result) syncAfterChange();
  return result ?? {};
}

export interface SyncOutcome {
  conflicts: number;
  downloaded: boolean;
  uploaded: boolean;
}

let running: Promise<SyncOutcome | null> | null = null;

/**
 * After an account change (device linked, revoked, recovery renewed): asks for a sync through the automatic
 * sync when it runs (its state shows in SyncIndicator, two syncs never overlap), directly otherwise.
 * Never awaited: the account action is done, even if a sync is slow or stuck (it has its own timeouts and
 * retries).
 */
function syncAfterChange(): void {
  if (hasAccountSyncEngine()) void requestAccountSync();
  else void syncNow().catch(() => null);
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
      // "Replace" chosen at set-up: the account's budget is taken as it is (nothing local is sent)...
      const base = await store.adoptBase();
      const local: BudgetState | null = base ? null : budgetStore.getSnapshot().state;
      const result = await sync().sync(local, todayOf());
      await budgetStore.flush();
      const current = budgetStore.getSnapshot().state;
      let next = result.state;
      if (base && current) {
        // ...then what was typed since the replacement is merged in (the empty budget is the base).
        next = mergeStates(base, current, result.state, { prefer: 'local' }).state;
      } else if (current && current !== local) {
        next = mergeStates(local, current, result.state, { prefer: 'local' }).state;
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        // Only the server's own state is marked: local changes merged in must still be sent (next sync).
        if (JSON.stringify(next) === JSON.stringify(result.state)) markAppliedBySync(next);
        await budgetStore.replaceAll(next);
      }
      // The replacement is settled once its result is saved here.
      if (base) await store.setAdoptBase(null);
      // Once per run: this device learns the recovery key (or puts its locks back) in the background.
      // Never replaces it here: a new recovery kit is only made where it can be shown (setUpSync).
      if (!recoveryKeySettled) {
        recoveryKeySettled = true;
        const keys = passwordSession.keysFor(user.email);
        void isPasswordAccount()
          .then(passwordAccount => settleRecoveryKey(keys?.wrapKey, passwordAccount, false))
          .then(
            () => undefined,
            () => undefined,
          );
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

/**
 * Deletes the account and all its sync data on the server, then this device's keys. Irreversible.
 * Email accounts give their password again (checked through authSecret) before anything is deleted.
 */
export async function deleteAccount(password?: string): Promise<void> {
  if (await isPasswordAccount()) {
    if (!password) throw new Error('Password required to delete an email account.');
    await confirmPassword(password);
  }
  await deleteAccountOnServer();
  await forgetThisDevice();
}

/** Forgets the link on this device only (after a revocation, or before signing in as someone else). */
export { isKitNoted, markKitNoted } from './kitReminder';

export async function forgetThisDevice(): Promise<void> {
  // The running client can no longer write: nothing comes back after the forget (F2).
  fence.open = false;
  fence = { open: true };
  client = null;
  recoveryKeySettled = false;
  await markKitNoted(false);
  await store.forget();
}

/** True when this device is the only active one of the account (signing out would leave none). */
export async function isLastDevice(): Promise<boolean> {
  if (!(await store.loadDevice())) return false;
  const devices = await sync()
    .devices()
    .catch(() => sync().devices({ offline: true }));
  return devices.filter(d => d.active).length <= 1;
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
