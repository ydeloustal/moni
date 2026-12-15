/**
 * Device side of the sync: Moni account creation, new devices (recovery key sealed by the password, request
 * approved from another device with a 6-digit code, QR pairing, recovery code), sync of the budget
 * (download, three-way merge, upload), and key management (device revocation, data key rotation, new
 * recovery code). Every linked device keeps the account's recovery key RK (§ 17): it puts the locks back
 * (password seal, block shared with the devices) and shows the recovery kit again; a revocation replaces it. Talks to the server through a SyncTransport only and checks every answer
 * cryptographically (docs/SYNC_PROTOCOLE.md, docs/SYNC_PROTOTYPE.md).
 *
 * PROTOTYPE: format 1 is a draft until its cryptographic review. Not wired to the app; fictitious data only.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import { sanitizeState } from '@/features/backup/domain/sanitize';
import type { BudgetState } from '@/types/domain';
import type { Day } from '@/utils/dates';
import { decodeBinary, decodeId, encodeBinary, encodeId } from '../domain/api';
import { authMessage, signAuth } from '../domain/crypto/auth';
import { equalBytes, utf8 } from '../domain/crypto/bytes';
import {
  createDevice,
  decodeDeviceRecord,
  decodePairingOffer,
  encodeDeviceRecord,
  encodePairingOffer,
  PAIRING_SECRET_LENGTH,
  type DeviceRecord,
  type DeviceSecrets,
} from '../domain/crypto/deviceKeys';
import {
  activeDevices,
  authorKeyFor,
  deviceKey,
  nextPosition,
  parseStatement,
  replayDeviceLog,
  signStatement,
  type DeviceLogState,
  type StatementBody,
} from '../domain/crypto/deviceLog';
import {
  deviceRequestCode,
  deviceRequestCommitment,
  REQUEST_NONCE_LENGTH,
} from '../domain/crypto/deviceRequest';
import { ContentType, openVersion, parseVersion, sealVersion } from '../domain/crypto/envelope';
import {
  ID_LENGTH,
  KEY_LENGTH,
  NONCE_LENGTH,
  SECRET_SEED_LENGTH,
  ZERO_HASH,
  ZERO_ID,
} from '../domain/crypto/format';
import {
  dataKeyCommitment,
  parseKeyWrap,
  RecipientKind,
  unwrapDataKey,
  wrapDataKey,
} from '../domain/crypto/keyWrap';
import { checkPairingConfirmation, pairingConfirmation } from '../domain/crypto/pairing';
import {
  decodeRecoveryCode,
  deriveRecoveryKeys,
  encodeRecoveryCode,
  type RecoveryKeys,
} from '../domain/crypto/recoveryCode';
import { openRecoveryKey, sealRecoveryKey } from '../domain/crypto/recoverySeal';
import {
  openRecoveryShare,
  parseRecoveryShare,
  sealRecoveryShare,
} from '../domain/crypto/recoveryShare';
import { mergeStates, same, type MergeConflict } from '../domain/merge';
import { createApiClient, SyncApiError, type DeviceRequestInfo } from './apiClient';
import type { LinkedDevice, PendingPairing, SyncStore } from './syncStore';
import type { SyncTransport } from './transport';

/** Required by createSyncClient: the caller states that only fictitious data goes through the draft protocol. */
export const DRAFT_PROTOCOL_ACK = 'format-1-draft:fictitious-data-only';

export interface SyncClientOptions {
  transport: SyncTransport;
  store: SyncStore;
  /** Identifier of the expected server: a login challenge from another server is refused. */
  serverId: string;
  /** Cryptographically secure random bytes (system generator). */
  random: (length: number) => Uint8Array;
  /** Milliseconds. Only used for informative dates and session expiry. */
  now: () => number;
  acknowledge: typeof DRAFT_PROTOCOL_ACK;
}

export type SyncClientErrorCode =
  | 'already-linked'
  | 'not-linked'
  | 'no-pending-pairing'
  | 'server-mismatch'
  | 'account-mismatch'
  | 'pairing-mismatch'
  | 'not-added'
  | 'already-in-account'
  | 'revoked'
  | 'rollback'
  | 'missing-key'
  | 'no-account'
  | 'wrong-recovery-code'
  | 'invalid-data'
  | 'not-ready'
  | 'busy'
  /** Changing the recovery key would drop the password seal: the password is needed (§ 17). */
  | 'needs-password';

export class SyncClientError extends Error {
  readonly code: SyncClientErrorCode;

  constructor(code: SyncClientErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'SyncClientError';
    this.code = code;
  }
}

export interface SyncResult {
  /** State the app must now keep locally. */
  state: BudgetState;
  /** What the merge could not reconcile automatically, to show to the user. */
  conflicts: MergeConflict[];
  downloaded: boolean;
  uploaded: boolean;
  /** Version number now shared by this device and the server. */
  version: number;
}

/** What the device list shows (from the signed log, never from the server's word). */
export interface DeviceInfo {
  deviceId: string;
  active: boolean;
  /** How it joined: first device, approved by another device, or with the recovery key. */
  addedBy: 'genesis' | 'device' | 'recovery';
  /** Milliseconds, from the device clock of the signer: informative only. */
  addedAt: number;
  revokedAt?: number;
  thisDevice: boolean;
}

/** Where a seal stands for a given password key: usable, absent, or made for another password or code. */
export type RecoverySealState = 'ok' | 'missing' | 'stale' | 'no-account';

/**
 * After ensureRecoveryKey: this device knows the recovery key in force ('ok'), or had to replace it
 * ('rotated', with the new code to offer once), or must wait for the password ('needs-password': a lock
 * could not be put back), or would have to replace it but was not allowed to ('waiting').
 */
export type RecoveryKeyOutcome =
  | { state: 'ok' }
  | { state: 'rotated'; recoveryCode: string }
  | { state: 'needs-password' }
  | { state: 'waiting' };

/** New device waiting for a request: compare `code` on both screens. */
export type DeviceRequestProgress =
  | { state: 'waiting' }
  | { state: 'confirm'; code: string }
  | { state: 'paired' }
  | { state: 'declined' };

/** A request seen by a device already in the account; `code` once the new device revealed its nonce. */
export interface IncomingDeviceRequest {
  id: string;
  deviceId: string;
  code: string | null;
  createdAt: number;
}

const MAX_ATTEMPTS = 3;
const SESSION_MARGIN_MS = 30_000;

const sameRecord = (a: DeviceRecord, b: DeviceRecord) =>
  equalBytes(a.deviceId, b.deviceId) &&
  equalBytes(a.signPublic, b.signPublic) &&
  equalBytes(a.kemPublic, b.kemPublic) &&
  a.maxFormat === b.maxFormat;

/** `key` if it is the recovery key the signed log has in force, null otherwise. */
function recoveryKeyInForce(key: Uint8Array | undefined, state: DeviceLogState): Uint8Array | null {
  if (!key) return null;
  return equalBytes(deriveRecoveryKeys(key).signPublic, state.recovery.signPublic) ? key : null;
}

export function createSyncClient(options: SyncClientOptions) {
  if (options.acknowledge !== DRAFT_PROTOCOL_ACK) {
    throw new Error('The sync protocol is a draft: fictitious data only (docs/SYNC_PROTOTYPE.md).');
  }
  const { store, random } = options;
  const api = createApiClient(options.transport);
  let session: { token: string; deviceId: string; expiresAt: number } | null = null;
  /**
   * Requests this device answered: the record it saw and its own nonce. Kept here, never taken back from the
   * server, which could otherwise change them after seeing the other side's nonce.
   */
  const answered = new Map<
    string,
    { record: DeviceRecord; commitment: Uint8Array; nonce: Uint8Array; requesterNonce?: Uint8Array }
  >();

  const seconds = () => Math.floor(options.now() / 1000);
  const newDevice = () =>
    createDevice({
      deviceId: random(ID_LENGTH),
      signSeed: random(SECRET_SEED_LENGTH),
      kemSeed: random(SECRET_SEED_LENGTH),
    });

  async function linked(): Promise<LinkedDevice> {
    const device = await store.loadDevice();
    if (!device) throw new SyncClientError('not-linked');
    return device;
  }

  /** Signs the server's challenge with this device's own key (D12). Returns the account the server names. */
  async function login(
    record: DeviceRecord,
    secrets: DeviceSecrets,
    expectedAccount: Uint8Array | null,
  ): Promise<Uint8Array> {
    const answer = await api.challenge(encodeId(record.deviceId));
    if (answer.serverId !== options.serverId) throw new SyncClientError('server-mismatch');
    const accountId = decodeId(answer.accountId, 'account id');
    if (expectedAccount && !equalBytes(accountId, expectedAccount)) {
      throw new SyncClientError('account-mismatch');
    }
    const challenge = decodeBinary(answer.challenge, 'challenge', 64);
    const message = authMessage(accountId, record.deviceId, options.serverId, challenge);
    const signature = signAuth(secrets.signSecret, message, random(32));
    const opened = await api.session({
      deviceId: encodeId(record.deviceId),
      challenge: answer.challenge,
      signature: encodeBinary(signature),
    });
    session = {
      token: opened.token,
      deviceId: encodeId(record.deviceId),
      expiresAt: opened.expiresAt,
    };
    return accountId;
  }

  async function withSession<T>(device: LinkedDevice, run: (token: string) => Promise<T>) {
    const start = async () => {
      try {
        await login(device.record, device.secrets, device.accountId);
      } catch (error) {
        // The server answers "not found" for a device that is no longer in the account.
        if (error instanceof SyncApiError && error.status === 404) {
          throw new SyncClientError('revoked');
        }
        throw error;
      }
      return (session as { token: string }).token;
    };
    const current = session;
    const token =
      current &&
      current.deviceId === encodeId(device.record.deviceId) &&
      current.expiresAt - SESSION_MARGIN_MS > options.now()
        ? current.token
        : await start();
    try {
      return await run(token);
    } catch (error) {
      if (error instanceof SyncApiError && error.status === 401) {
        session = null;
        return run(await start());
      }
      throw error;
    }
  }

  /** Data keys wrapped for this device, checked against the signed log (sender, commitment). */
  async function fetchKeys(
    token: string,
    device: Pick<LinkedDevice, 'accountId' | 'record' | 'secrets' | 'dataKeys'>,
    state: DeviceLogState,
  ): Promise<Record<number, Uint8Array>> {
    const keys = { ...device.dataKeys };
    for (const text of await api.wraps(token)) {
      const bytes = decodeBinary(text, 'key wrap');
      const { header } = parseKeyWrap(bytes);
      const info = state.epochs[header.epoch];
      if (keys[header.epoch] || !info) continue;
      keys[header.epoch] = unwrapDataKey(bytes, {
        accountId: device.accountId,
        epoch: header.epoch,
        recipientKind: RecipientKind.Device,
        recipientId: device.record.deviceId,
        senderSignPublic: authorKeyFor(state, header.epoch, header.senderDeviceId),
        commitment: info.commitment,
        recipientKemSecret: device.secrets.kemSecret,
      });
    }
    if (!keys[state.epoch]) throw new SyncClientError('missing-key', `epoch ${state.epoch}`);
    return keys;
  }

  /**
   * Reads the statements after the last one this device accepted and replays the whole log: a server that
   * rewrote the past breaks the chain, a forged statement breaks a signature.
   */
  async function refresh(token: string, device: LinkedDevice) {
    const fresh = (await api.log(token, device.log.length - 1)).map(s =>
      decodeBinary(s, 'statement'),
    );
    const log = fresh.length > 0 ? [...device.log, ...fresh] : device.log;
    const state = replayDeviceLog(log);
    if (!equalBytes(state.accountId, device.accountId))
      throw new SyncClientError('account-mismatch');
    if (!state.devices[deviceKey(device.record.deviceId)]?.active) {
      throw new SyncClientError('revoked');
    }
    const dataKeys = device.dataKeys[state.epoch]
      ? device.dataKeys
      : await fetchKeys(token, device, state);
    const next =
      fresh.length > 0 || dataKeys !== device.dataKeys ? { ...device, log, dataKeys } : device;
    if (next !== device) await store.saveDevice(next);
    return { device: next, state };
  }

  function seal(
    device: Pick<LinkedDevice, 'accountId' | 'record' | 'secrets'>,
    dataKey: Uint8Array,
    epoch: number,
    number: number,
    parentHash: Uint8Array,
    budget: BudgetState,
  ) {
    const bytes = sealVersion({
      header: {
        accountId: device.accountId,
        epoch,
        versionNumber: number,
        parentHash,
        schemaVersion: budget.schemaVersion,
        contentType: ContentType.BudgetStateJson,
        authorDeviceId: device.record.deviceId,
        nonce: random(NONCE_LENGTH),
      },
      dataKey,
      plaintext: utf8(JSON.stringify(budget)),
      authorSignSecret: device.secrets.signSecret,
      signatureEntropy: random(32),
    });
    return { bytes, hash: parseVersion(bytes).hash };
  }

  async function download(
    token: string,
    device: LinkedDevice,
    state: DeviceLogState,
    head: { number: number; hash: Uint8Array },
    today: Day,
  ): Promise<{ budget: BudgetState; epoch: number }> {
    const bytes = decodeBinary(await api.version(token, head.number), 'version');
    const parsed = parseVersion(bytes);
    if (parsed.header.versionNumber !== head.number || !equalBytes(parsed.hash, head.hash)) {
      throw new SyncClientError('invalid-data', 'the server sent another version than its head');
    }
    const synced = device.synced;
    if (
      synced &&
      head.number === synced.number + 1 &&
      !equalBytes(parsed.header.parentHash, synced.hash)
    ) {
      throw new SyncClientError('rollback', 'the new version does not follow the last one');
    }
    const dataKey = device.dataKeys[parsed.header.epoch];
    if (!dataKey) throw new SyncClientError('missing-key', `epoch ${parsed.header.epoch}`);
    const opened = openVersion(bytes, {
      accountId: device.accountId,
      dataKey,
      authorSignPublic: authorKeyFor(state, parsed.header.epoch, parsed.header.authorDeviceId),
    });
    let budget: BudgetState;
    try {
      budget = sanitizeState(JSON.parse(new TextDecoder().decode(opened.plaintext)), today);
    } catch {
      throw new SyncClientError('invalid-data', 'the version does not contain a valid budget');
    }
    if (budget.schemaVersion !== parsed.header.schemaVersion) {
      throw new SyncClientError('invalid-data', 'schema version');
    }
    return { budget, epoch: parsed.header.epoch };
  }

  /** Signs the next statement of `log` with this device's key. */
  function signNext(
    log: Uint8Array[],
    device: Pick<LinkedDevice, 'record' | 'secrets'>,
    body: StatementBody,
  ): Uint8Array {
    return signStatement(
      {
        ...nextPosition(replayDeviceLog(log)),
        createdAt: seconds(),
        signer: { kind: 'device', deviceId: device.record.deviceId },
        body,
      },
      device.secrets.signSecret,
      random(32),
    );
  }

  /**
   * Opens a new epoch (SYNC_PROTOCOLE § 9.5), after the statements `before` (revocation, recovery change):
   * a new data key, wrapped for every device still active and for the recovery key in force, all sent in
   * one append that the server accepts only if the log did not move. The new version follows at the next
   * sync, which uploads whenever the head is in an older epoch.
   */
  async function rotate(
    token: string,
    device: LinkedDevice,
    state: DeviceLogState,
    before: StatementBody[],
    recoverySeal?: Uint8Array | null,
    /** The recovery key that `before` puts in force (CHANGE_RECOVERY), kept by this device. */
    newRecoveryKey?: Uint8Array,
  ): Promise<LinkedDevice> {
    const epoch = state.epoch + 1;
    const dataKey = random(KEY_LENGTH);
    let log = device.log;
    const statements: Uint8Array[] = [];
    const body: StatementBody[] = [
      ...before,
      {
        kind: 'rotate-epoch',
        epoch,
        commitment: dataKeyCommitment(device.accountId, epoch, dataKey),
      },
    ];
    for (const item of body) {
      const statement = signNext(log, device, item);
      statements.push(statement);
      log = [...log, statement];
    }
    const next = replayDeviceLog(log);
    const wrap = (recipientKind: 1 | 2, recipientId: Uint8Array, kemPublic: Uint8Array) =>
      encodeBinary(
        wrapDataKey({
          header: {
            accountId: device.accountId,
            epoch,
            recipientKind,
            recipientId,
            senderDeviceId: device.record.deviceId,
          },
          dataKey,
          recipientKemPublic: kemPublic,
          senderSignSecret: device.secrets.signSecret,
          ephemeralSeed: random(32),
          signatureEntropy: random(32),
        }),
      );
    const wraps = [
      ...activeDevices(next).map(r => wrap(RecipientKind.Device, r.deviceId, r.kemPublic)),
      wrap(RecipientKind.Recovery, ZERO_ID, next.recovery.kemPublic),
    ];
    // The recovery key in force, shared under the new data key: only the devices still active (and the
    // recovery key itself) can open it (§ 17). Unknown here (device linked before 15/12/2026): no block.
    const recoveryKey = recoveryKeyInForce(newRecoveryKey ?? device.recoveryKey, next);
    await api.appendLog(token, {
      statements: statements.map(encodeBinary),
      wraps,
      pairing: [],
      expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
      ...(recoverySeal === undefined
        ? {}
        : { recoverySeal: recoverySeal ? encodeBinary(recoverySeal) : null }),
      ...(recoveryKey
        ? { recoveryShare: encodeBinary(shareFor(device.accountId, epoch, dataKey, recoveryKey)) }
        : {}),
    });
    const saved: LinkedDevice = {
      ...device,
      log,
      dataKeys: { ...device.dataKeys, [epoch]: dataKey },
      ...(newRecoveryKey ? { recoveryKey: newRecoveryKey } : {}),
    };
    await store.saveDevice(saved);
    return saved;
  }

  /** Runs `change` on fresh state, again after a 409 (another device wrote meanwhile). */
  async function withFreshLog<T>(
    token: string,
    start: LinkedDevice,
    change: (device: LinkedDevice, state: DeviceLogState) => Promise<T>,
  ): Promise<T> {
    let device = start;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const refreshed = await refresh(token, device);
      device = refreshed.device;
      try {
        return await change(device, refreshed.state);
      } catch (error) {
        if (error instanceof SyncApiError && error.status === 409) continue;
        throw error;
      }
    }
    throw new SyncClientError('busy');
  }

  /**
   * A revocation (or a recovery change) left without its rotation, for instance by a device that left the
   * account: any active device completes it before writing.
   */
  async function completeRotation(token: string, device: LinkedDevice, state: DeviceLogState) {
    if (!state.rotationPending) return { device, state };
    const rotated = await rotate(token, device, state, []);
    return { device: rotated, state: replayDeviceLog(rotated.log) };
  }

  /** Adds a device to the account (ADD_DEVICE + data key wrapped for it), signed by this device. */
  async function addDevice(
    record: DeviceRecord,
    extra: { pairingSecret?: Uint8Array; deviceRequest?: string },
  ): Promise<void> {
    const start = await linked();
    await withSession(start, token =>
      withFreshLog(token, start, async (fresh, freshState) => {
        const { device, state } = await completeRotation(token, fresh, freshState);
        if (state.devices[deviceKey(record.deviceId)]) {
          throw new SyncClientError('already-in-account');
        }
        const statement = signNext(device.log, device, { kind: 'add-device', device: record });
        const wrap = wrapDataKey({
          header: {
            accountId: device.accountId,
            epoch: state.epoch,
            recipientKind: RecipientKind.Device,
            recipientId: record.deviceId,
            senderDeviceId: device.record.deviceId,
          },
          dataKey: device.dataKeys[state.epoch],
          recipientKemPublic: record.kemPublic,
          senderSignSecret: device.secrets.signSecret,
          ephemeralSeed: random(32),
          signatureEntropy: random(32),
        });
        const pairing = extra.pairingSecret
          ? [
              {
                deviceId: encodeId(record.deviceId),
                confirmation: encodeBinary(
                  pairingConfirmation(
                    extra.pairingSecret,
                    device.accountId,
                    parseStatement(statement).hash,
                  ),
                ),
              },
            ]
          : [];
        await api.appendLog(token, {
          statements: [encodeBinary(statement)],
          wraps: [encodeBinary(wrap)],
          pairing,
          expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
          ...(extra.deviceRequest ? { deviceRequest: extra.deviceRequest } : {}),
        });
        // Kept only if the log, with this statement, still replays.
        const log = [...device.log, statement];
        replayDeviceLog(log);
        await store.saveDevice({ ...device, log });
      }),
    );
  }

  /**
   * Joins the signed-in user's account with the recovery key (SYNC_PROTOCOLE § 9.3): signs the statement
   * adding this device, then opens the data key wrapped for the recovery key. The key never leaves the device.
   */
  async function joinWithRecoveryKey(recoveryKey: Uint8Array): Promise<{ accountId: string }> {
    const recovery: RecoveryKeys = deriveRecoveryKeys(recoveryKey);
    if (await store.loadDevice()) throw new SyncClientError('already-linked');
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await api.accountStatus();
      if (!current) throw new SyncClientError('no-account');
      const log = current.statements.map(s => decodeBinary(s, 'statement'));
      const state = replayDeviceLog(log);
      const accountId = decodeId(current.accountId, 'account id');
      if (!equalBytes(state.accountId, accountId)) throw new SyncClientError('account-mismatch');
      if (!equalBytes(state.recovery.signPublic, recovery.signPublic)) {
        throw new SyncClientError('wrong-recovery-code');
      }
      const { record, secrets } = newDevice();
      const statement = signStatement(
        {
          ...nextPosition(state),
          createdAt: seconds(),
          signer: { kind: 'recovery' },
          body: { kind: 'recovery-add-device', device: record },
        },
        recovery.signSecret,
        random(32),
      );
      let answer;
      try {
        answer = await api.recover({
          statements: [encodeBinary(statement)],
          expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
        });
      } catch (error) {
        if (error instanceof SyncApiError && error.status === 409) continue;
        throw error;
      }
      const nextLog = [...log, statement];
      const next = replayDeviceLog(nextLog);
      if (answer.accountId !== current.accountId) throw new SyncClientError('account-mismatch');
      const dataKeys: Record<number, Uint8Array> = {};
      for (const text of answer.recoveryWraps) {
        const bytes = decodeBinary(text, 'key wrap');
        const { header } = parseKeyWrap(bytes);
        const info = next.epochs[header.epoch];
        if (dataKeys[header.epoch] || !info) continue;
        try {
          dataKeys[header.epoch] = unwrapDataKey(bytes, {
            accountId,
            epoch: header.epoch,
            recipientKind: RecipientKind.Recovery,
            recipientId: ZERO_ID,
            senderSignPublic: authorKeyFor(next, header.epoch, header.senderDeviceId),
            commitment: info.commitment,
            recipientKemSecret: recovery.kemSecret,
          });
        } catch (error) {
          // An older epoch may have been wrapped for a replaced recovery key: only the current one matters.
          if (header.epoch === next.epoch) throw error;
        }
      }
      if (!dataKeys[next.epoch]) throw new SyncClientError('missing-key', `epoch ${next.epoch}`);
      await store.saveDevice({
        accountId,
        record,
        secrets,
        log: nextLog,
        dataKeys,
        synced: null,
        // Known here (password or recovery code): kept, it is the key in force (checked above).
        recoveryKey,
      });
      return { accountId: current.accountId };
    }
    throw new SyncClientError('busy');
  }

  /** The recovery key sealed in `seal`, if `wrapKey` opens it and it is still the key in force. */
  function openSeal(
    current: { accountId: string; statements: string[]; recoverySeal: string | null },
    wrapKey: Uint8Array,
  ): { state: RecoverySealState; recoveryKey?: Uint8Array } {
    if (!current.recoverySeal) return { state: 'missing' };
    const state = replayDeviceLog(current.statements.map(s => decodeBinary(s, 'statement')));
    const accountId = decodeId(current.accountId, 'account id');
    if (!equalBytes(state.accountId, accountId)) throw new SyncClientError('account-mismatch');
    let recoveryKey: Uint8Array;
    try {
      recoveryKey = openRecoveryKey(decodeBinary(current.recoverySeal, 'recovery seal', 1024), {
        accountId,
        wrapKey,
      });
    } catch {
      return { state: 'stale' };
    }
    const keys = deriveRecoveryKeys(recoveryKey);
    if (!equalBytes(keys.signPublic, state.recovery.signPublic)) return { state: 'stale' };
    return { state: 'ok', recoveryKey };
  }

  const sealFor = (accountId: Uint8Array, recoveryKey: Uint8Array, wrapKey: Uint8Array) =>
    sealRecoveryKey({ accountId, recoveryKey, wrapKey, nonce: random(NONCE_LENGTH) });

  const shareFor = (
    accountId: Uint8Array,
    epoch: number,
    dataKey: Uint8Array,
    recoveryKey: Uint8Array,
  ) => sealRecoveryShare({ accountId, epoch, dataKey, recoveryKey, nonce: random(NONCE_LENGTH) });

  /**
   * Replacing the recovery key deletes the password seal unless a new one comes with it: refused without
   * the password key when the account has a seal (or when an older server cannot say), so that no device
   * ever loses the password sign-in because of a rotation made without the password.
   */
  async function checkSealKept(token: string, sealWith: Uint8Array | undefined) {
    if (sealWith) return;
    const { seal } = await api.recoveryLocks(token);
    if (seal !== null) throw new SyncClientError('needs-password');
  }

  /**
   * New device whose request was approved: checks in the signed log that it was added, by the device whose
   * code was shown, then keeps its keys. 'not-in-account' when the server does not know this device.
   */
  async function joinIfAdded(
    pending: PendingPairing,
    answer: NonNullable<NonNullable<PendingPairing['request']>['answer']>,
  ): Promise<'paired' | 'not-in-account'> {
    const expected = decodeId(answer.accountId, 'account id');
    let accountId: Uint8Array;
    try {
      accountId = await login(pending.record, pending.secrets, expected);
    } catch (error) {
      if (error instanceof SyncApiError && error.status === 404) return 'not-in-account';
      throw error;
    }
    const token = (session as { token: string }).token;
    const log = (await api.log(token, -1)).map(s => decodeBinary(s, 'statement'));
    const state = replayDeviceLog(log);
    if (!equalBytes(state.accountId, accountId)) throw new SyncClientError('account-mismatch');
    const entry = state.devices[deviceKey(pending.record.deviceId)];
    const adder = entry ? parseStatement(log[entry.addedAtSeq]).signer : null;
    if (
      !entry?.active ||
      entry.addedBy !== 'device' ||
      !sameRecord(entry.record, pending.record) ||
      adder?.kind !== 'device' ||
      encodeId(adder.deviceId) !== answer.approverId
    ) {
      throw new SyncClientError('not-added');
    }
    const base = { accountId, record: pending.record, secrets: pending.secrets, dataKeys: {} };
    const dataKeys = await fetchKeys(token, base, state);
    await store.saveDevice({ ...base, log, dataKeys, synced: null });
    await store.savePending(null);
    return 'paired';
  }

  /**
   * New recovery key, from a device of the account: `before` (a revocation) + CHANGE_RECOVERY + rotation,
   * in one append, with every lock of the new key: the password seal (`sealWith`, required when the account
   * has one), the block shared with the remaining devices, and the key kept by this device (§ 17).
   */
  async function replaceRecoveryKey(
    token: string,
    device: LinkedDevice,
    state: DeviceLogState,
    sealWith: Uint8Array | undefined,
    before: StatementBody[] = [],
    /**
     * Revocation (E1): never blocked by the password. Without it, the password seal, which would hold the
     * old key, is deleted in the same append; ensureRecoveryKey seals the new key again the next time the
     * password is typed.
     */
    dropSealWithoutPassword = false,
  ): Promise<{ recoveryCode: string }> {
    if (!dropSealWithoutPassword) await checkSealKept(token, sealWith);
    const recoveryKey = random(KEY_LENGTH);
    const recovery = deriveRecoveryKeys(recoveryKey);
    await rotate(
      token,
      device,
      state,
      [
        ...before,
        {
          kind: 'change-recovery',
          recoverySignPublic: recovery.signPublic,
          recoveryKemPublic: recovery.kemPublic,
        },
      ],
      sealWith ? sealFor(device.accountId, recoveryKey, sealWith) : null,
      recoveryKey,
    );
    return { recoveryCode: encodeRecoveryCode(recoveryKey) };
  }

  /** New recovery key (CHANGE_RECOVERY + rotation, with its locks), from a device of the account. */
  async function changeRecoveryKey(sealWith?: Uint8Array): Promise<{ recoveryCode: string }> {
    const start = await linked();
    return withSession(start, token =>
      withFreshLog(token, start, async (fresh, freshState) => {
        const { device, state } = await completeRotation(token, fresh, freshState);
        return replaceRecoveryKey(token, device, state, sealWith);
      }),
    );
  }

  /**
   * Makes sure this linked device knows the recovery key in force and that its locks are in place
   * (§ 17, docs/ARCHITECTURE_CLES_COMPTE.md § 6), without ever weakening one:
   * 1. it learns RK from the block shared under a data key it holds, or from the password seal;
   * 2. knowing RK, it shares it under the current data key and puts the password seal back if it is
   *    missing or made for another password (no new code: the key does not change);
   * 3. not knowing RK (device linked before 15/12/2026 on an account no device has migrated yet), it
   *    replaces it ONCE, only if every lock can be redone in the same append: with `wrapKey` when the
   *    account has a password seal or is an email account; `mayRotate` false defers it ('waiting').
   */
  async function ensureRecoveryKeyOf(options: {
    wrapKey?: Uint8Array;
    passwordAccount: boolean;
    mayRotate: boolean;
  }): Promise<RecoveryKeyOutcome> {
    const start = await linked();
    return withSession(start, token =>
      withFreshLog(token, start, async (fresh, freshState): Promise<RecoveryKeyOutcome> => {
        let { device, state } = await completeRotation(token, fresh, freshState);
        const locks = await api.recoveryLocks(token);
        const share = locks.share ? decodeBinary(locks.share, 'recovery share', 1024) : null;
        const seal = locks.seal ? decodeBinary(locks.seal, 'recovery seal', 1024) : null;

        let recoveryKey = recoveryKeyInForce(device.recoveryKey, state);
        if (!recoveryKey && share) recoveryKey = openShare(device, state, share);
        if (!recoveryKey && seal && options.wrapKey) {
          recoveryKey = openSealed(device, state, seal, options.wrapKey);
        }
        if (recoveryKey && !equalBytes(recoveryKey, device.recoveryKey ?? new Uint8Array(0))) {
          device = { ...device, recoveryKey };
          await store.saveDevice(device);
        }

        if (recoveryKey) {
          const shared =
            share &&
            parseRecoveryShare(share).epoch === state.epoch &&
            openShare(device, state, share) !== null;
          if (!shared) {
            await api.putRecoveryShare(token, {
              share: encodeBinary(
                shareFor(device.accountId, state.epoch, device.dataKeys[state.epoch], recoveryKey),
              ),
              expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
            });
          }
          if (options.wrapKey && !(seal && openSealed(device, state, seal, options.wrapKey))) {
            // Missing (older account) or made for another password (forgotten password): the same key,
            // sealed again with the password just typed. The recovery code does not change.
            await api.putRecoverySeal(
              token,
              encodeBinary(sealFor(device.accountId, recoveryKey, options.wrapKey)),
              { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
            );
          }
          return { state: 'ok' };
        }

        // RK unknown on this device and nowhere to learn it from: it is replaced once, all locks with it.
        const sealNeeded = locks.seal !== null || options.passwordAccount;
        if (sealNeeded && !options.wrapKey) return { state: 'needs-password' };
        if (!options.mayRotate) return { state: 'waiting' };
        const { recoveryCode } = await replaceRecoveryKey(token, device, state, options.wrapKey);
        return { state: 'rotated', recoveryCode };
      }),
    );
  }

  /** Right after a join with the recovery key: its locks, best effort (the join itself succeeded). */
  async function shareAfterJoin(wrapKey: Uint8Array | undefined): Promise<void> {
    try {
      await ensureRecoveryKeyOf({ wrapKey, passwordAccount: false, mayRotate: false });
    } catch {
      // Put back at the next set-up (ensureRecoveryKey).
    }
  }

  /** RK from the shared block, if this device holds the epoch's data key and RK is the key in force. */
  function openShare(
    device: LinkedDevice,
    state: DeviceLogState,
    share: Uint8Array,
  ): Uint8Array | null {
    try {
      const { epoch } = parseRecoveryShare(share);
      const dataKey = device.dataKeys[epoch];
      if (!dataKey) return null;
      const key = openRecoveryShare(share, { accountId: device.accountId, dataKey });
      return recoveryKeyInForce(key, state);
    } catch {
      return null;
    }
  }

  /** RK from the password seal, if it opens with `wrapKey` and RK is the key in force. */
  function openSealed(
    device: LinkedDevice,
    state: DeviceLogState,
    seal: Uint8Array,
    wrapKey: Uint8Array,
  ): Uint8Array | null {
    try {
      return recoveryKeyInForce(
        openRecoveryKey(seal, { accountId: device.accountId, wrapKey }),
        state,
      );
    } catch {
      return null;
    }
  }

  return {
    /**
     * First device: creates the Moni account. The recovery code is returned to show once; the device keeps
     * the key itself in its secure storage (§ 17), like its other keys.
     */
    async createAccount(
      initial: BudgetState,
      options: { sealWith?: Uint8Array } = {},
    ): Promise<{ accountId: string; recoveryCode: string }> {
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      const accountId = random(ID_LENGTH);
      const recoveryKey = random(KEY_LENGTH);
      const recovery = deriveRecoveryKeys(recoveryKey);
      const { record, secrets } = newDevice();
      const dataKey = random(KEY_LENGTH);
      const genesis = signStatement(
        {
          accountId,
          seq: 0,
          prevHash: ZERO_HASH,
          createdAt: seconds(),
          signer: { kind: 'device', deviceId: record.deviceId },
          body: {
            kind: 'genesis',
            device: record,
            recoverySignPublic: recovery.signPublic,
            recoveryKemPublic: recovery.kemPublic,
            commitment: dataKeyCommitment(accountId, 1, dataKey),
          },
        },
        secrets.signSecret,
        random(32),
      );
      const recoveryWrap = wrapDataKey({
        header: {
          accountId,
          epoch: 1,
          recipientKind: RecipientKind.Recovery,
          recipientId: ZERO_ID,
          senderDeviceId: record.deviceId,
        },
        dataKey,
        recipientKemPublic: recovery.kemPublic,
        senderSignSecret: secrets.signSecret,
        ephemeralSeed: random(32),
        signatureEntropy: random(32),
      });
      const version = seal({ accountId, record, secrets }, dataKey, 1, 1, ZERO_HASH, initial);
      const created = await api.createAccount({
        genesis: encodeBinary(genesis),
        recoveryWrap: encodeBinary(recoveryWrap),
        version: encodeBinary(version.bytes),
        ...(options.sealWith
          ? { recoverySeal: encodeBinary(sealFor(accountId, recoveryKey, options.sealWith)) }
          : {}),
        recoveryShare: encodeBinary(shareFor(accountId, 1, dataKey, recoveryKey)),
      });
      if (
        created.accountId !== encodeId(accountId) ||
        created.versionHead.number !== 1 ||
        !equalBytes(created.versionHead.hash, version.hash)
      ) {
        throw new SyncClientError('invalid-data', 'unexpected answer to the account creation');
      }
      await store.saveDevice({
        accountId,
        record,
        secrets,
        log: [genesis],
        dataKeys: { 1: dataKey },
        synced: { number: 1, hash: version.hash, base: initial, epoch: 1 },
        recoveryKey,
      });
      return { accountId: encodeId(accountId), recoveryCode: encodeRecoveryCode(recoveryKey) };
    },

    /**
     * New device of a signed-in user, without any other device at hand: joins the user's account with the
     * recovery code (SYNC_PROTOCOLE § 9.3). The code never leaves the device: it signs the statement adding
     * this device and opens the data key wrapped for it. Production server only (it needs a signed-in user).
     */
    async restoreWithRecoveryCode(
      code: string,
      options: { sealWith?: Uint8Array } = {},
    ): Promise<{ accountId: string }> {
      let recoveryKey: Uint8Array;
      try {
        recoveryKey = decodeRecoveryCode(code);
      } catch {
        throw new SyncClientError('wrong-recovery-code');
      }
      const joined = await joinWithRecoveryKey(recoveryKey);
      // The code is known here: its locks are put back (block shared with the devices, and the password
      // seal when the password is known: forgotten password, older account). Best effort: the join already
      // succeeded and must never fail because of them; the next set-up repairs anything still missing.
      await shareAfterJoin(options.sealWith);
      return joined;
    },

    /**
     * New device of an email account (SYNC_PROTOCOLE § 15): opens the recovery key sealed by the password
     * and joins with it, without QR code nor recovery code. 'no-seal' / 'stale-seal': another way is needed
     * (request to another device, recovery code).
     */
    async joinWithPassword(
      wrapKey: Uint8Array,
    ): Promise<'joined' | 'no-account' | 'no-seal' | 'stale-seal'> {
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      const current = await api.accountStatus();
      if (!current) return 'no-account';
      const opened = openSeal(current, wrapKey);
      if (opened.state === 'missing') return 'no-seal';
      if (opened.state !== 'ok' || !opened.recoveryKey) return 'stale-seal';
      await joinWithRecoveryKey(opened.recoveryKey);
      await shareAfterJoin(wrapKey);
      return 'joined';
    },

    /** Whether the server's seal opens with this password key and holds the recovery key in force. */
    async recoverySealState(wrapKey: Uint8Array): Promise<RecoverySealState> {
      const current = await api.accountStatus();
      if (!current) return 'no-account';
      return openSeal(current, wrapKey).state;
    },

    /**
     * Linked device of an email account: makes sure a new device can join with the password. Seal missing
     * (older account) or made for another password (forgotten password): sealed again with the same
     * recovery key when this device knows it; otherwise the key is replaced (once) and the NEW recovery
     * code is returned, to show once. Null when the code did not change.
     */
    async ensureRecoverySeal(wrapKey: Uint8Array): Promise<{ recoveryCode: string } | null> {
      const outcome = await ensureRecoveryKeyOf({
        wrapKey,
        passwordAccount: true,
        mayRotate: true,
      });
      return outcome.state === 'rotated' ? { recoveryCode: outcome.recoveryCode } : null;
    },

    /** See ensureRecoveryKeyOf (§ 17): this device learns or puts back the recovery key and its locks. */
    ensureRecoveryKey: ensureRecoveryKeyOf,

    /**
     * The recovery code in force, from the key this device keeps (« Voir mon kit de secours »). Null when
     * this device does not know it yet (ensureRecoveryKey). Online, the log is read first so that a code
     * replaced on another device is never shown; `offline` uses what this device already knows.
     */
    async recoveryCode(options: { offline?: boolean } = {}): Promise<string | null> {
      let device = await linked();
      if (!options.offline) {
        device = await withSession(device, async token => (await refresh(token, device)).device);
      }
      const key = recoveryKeyInForce(device.recoveryKey, replayDeviceLog(device.log));
      return key ? encodeRecoveryCode(key) : null;
    },

    /**
     * Password changed while signed in: the same recovery key, sealed again with the new password. When
     * neither this device nor the old password gives the key, falls back to a new recovery key (returned,
     * to show once).
     */
    async resealRecovery(
      oldWrapKey: Uint8Array,
      newWrapKey: Uint8Array,
    ): Promise<{ recoveryCode: string } | null> {
      const start = await linked();
      // Read and written against the same log head (M1): a revocation in between makes the server
      // refuse the seal (409), and the whole step runs again on the new recovery key.
      const result = await withSession(start, token =>
        withFreshLog(token, start, async (fresh, freshState) => {
          const { device, state } = await completeRotation(token, fresh, freshState);
          const { seal: sealText } = await api.recoveryLocks(token);
          const seal = sealText ? decodeBinary(sealText, 'recovery seal', 1024) : null;
          const recoveryKey =
            recoveryKeyInForce(device.recoveryKey, state) ??
            (seal ? openSealed(device, state, seal, oldWrapKey) : null);
          if (recoveryKey) {
            await api.putRecoverySeal(
              token,
              encodeBinary(sealFor(device.accountId, recoveryKey, newWrapKey)),
              { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
            );
            return 'sealed' as const;
          }
          if (seal && openSealed(device, state, seal, newWrapKey)) return 'sealed' as const;
          return 'unknown' as const;
        }),
      );
      return result === 'sealed' ? null : changeRecoveryKey(newWrapKey);
    },

    /** New recovery code: the old one stops working (its wraps are no longer served). Shown once. */
    changeRecovery: (options: { sealWith?: Uint8Array } = {}) =>
      changeRecoveryKey(options.sealWith),

    /**
     * Removes a device from the account (SYNC_PROTOCOLE § 9.4, § 17): REVOKE_DEVICE + CHANGE_RECOVERY +
     * ROTATE_EPOCH in one append. The removed device knew the recovery key: it is replaced with its locks
     * (block shared with the remaining devices; this device's copy; the password seal with `sealWith`).
     * Never blocked by the password: without `sealWith`, the seal (which would hold the old key) is deleted,
     * and put back by ensureRecoveryKey the next time the password is typed. The server refuses the device at once; it never receives the
     * new data key, and its old recovery key no longer signs nor opens anything. Returns the new recovery
     * code, to offer once (it can be shown again later).
     */
    async revokeDevice(
      deviceId: string,
      options: { sealWith?: Uint8Array } = {},
    ): Promise<{ recoveryCode: string }> {
      const start = await linked();
      if (deviceId === encodeId(start.record.deviceId)) {
        throw new SyncClientError('invalid-data', 'use leave() for this device');
      }
      const target = decodeId(deviceId, 'device id');
      return withSession(start, token =>
        withFreshLog(token, start, async (device, state) => {
          if (!state.devices[deviceId]?.active) throw new SyncClientError('not-added');
          return replaceRecoveryKey(
            token,
            device,
            state,
            options.sealWith,
            [{ kind: 'revoke-device', deviceId: target }],
            true,
          );
        }),
      );
    },

    /**
     * This device leaves the account (sign-out): it revokes itself. It can no longer sign the rotation; the
     * next device that syncs completes it. The caller then forgets the local keys.
     */
    async leave(): Promise<void> {
      const start = await linked();
      await withSession(start, token =>
        withFreshLog(token, start, async (device, state) => {
          const statement = signNext(device.log, device, {
            kind: 'revoke-device',
            deviceId: device.record.deviceId,
          });
          await api.appendLog(token, {
            statements: [encodeBinary(statement)],
            wraps: [],
            pairing: [],
            expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
          });
        }),
      );
      session = null;
    },

    /** Devices of the account, from the signed log (refreshed from the server first). */
    async devices(options: { offline?: boolean } = {}): Promise<DeviceInfo[]> {
      let device = await linked();
      if (!options.offline) {
        device = await withSession(device, async token => (await refresh(token, device)).device);
      }
      const state = replayDeviceLog(device.log);
      const own = encodeId(device.record.deviceId);
      const createdAt = (seq: number) => parseStatement(device.log[seq]).createdAt * 1000;
      return Object.entries(state.devices)
        .map(([id, entry]) => ({
          deviceId: id,
          active: entry.active,
          addedBy: entry.addedBy,
          addedAt: createdAt(entry.addedAtSeq),
          ...(entry.revokedAtSeq !== undefined ? { revokedAt: createdAt(entry.revokedAtSeq) } : {}),
          thisDevice: id === own,
        }))
        .sort((a, b) => a.addedAt - b.addedAt);
    },

    /* ---------- device requests (SYNC_PROTOCOLE § 16) ---------- */

    /** New device of a signed-in user: asks the account's devices to add it. */
    async requestDevice(): Promise<void> {
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      const { record, secrets } = newDevice();
      const nonce = random(REQUEST_NONCE_LENGTH);
      const created = await api.createDeviceRequest({
        record: encodeBinary(encodeDeviceRecord(record)),
        commitment: encodeBinary(deviceRequestCommitment(nonce)),
      });
      await store.savePending({ record, secrets, secret: nonce, request: { id: created.id } });
    },

    /**
     * New device: follows its request. Reveals its nonce once a device answered, then shows the code;
     * once approved, checks that it was added to the account and by the device of the code.
     */
    async checkDeviceRequest(): Promise<DeviceRequestProgress> {
      const pending = await store.loadPending();
      if (!pending?.request) throw new SyncClientError('no-pending-pairing');
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      let view: DeviceRequestInfo;
      try {
        view = await api.deviceRequest(pending.request.id);
      } catch (error) {
        if (error instanceof SyncApiError && error.status === 404) {
          // Expired or purged. If it was approved meanwhile, this device is in the account: the signed
          // log says so, and its keys must be kept (otherwise it stays there as a ghost).
          const answer = pending.request.answer;
          if (answer && (await joinIfAdded(pending, answer)) === 'paired') {
            return { state: 'paired' };
          }
          await store.savePending(null);
          return { state: 'declined' };
        }
        throw error;
      }
      if (view.status === 'declined') {
        await store.savePending(null);
        return { state: 'declined' };
      }
      let answer = pending.request.answer;
      if (!answer) {
        if (!view.approver) return { state: 'waiting' };
        // The first answer is the one the code covers: it is kept, whatever the server says later.
        answer = {
          accountId: encodeId(view.accountId),
          approverId: encodeId(view.approver.deviceId),
          approverNonce: view.approver.nonce,
        };
        await store.savePending({ ...pending, request: { ...pending.request, answer } });
      }
      if (!view.requesterNonce)
        await api.revealDeviceRequest(pending.request.id, encodeBinary(pending.secret));
      const code = deviceRequestCode({
        record: pending.record,
        accountId: decodeId(answer.accountId, 'account id'),
        approverDeviceId: decodeId(answer.approverId, 'approver id'),
        requesterNonce: pending.secret,
        approverNonce: answer.approverNonce,
      });
      if (view.status !== 'approved') return { state: 'confirm', code };
      return (await joinIfAdded(pending, answer)) === 'paired'
        ? { state: 'paired' }
        : { state: 'confirm', code };
    },

    /**
     * New device: gives up its request. The server is told (the request closes on every device), then
     * the keys are forgotten. The server refuses (409) once a device of the account is adding this one
     * ('approving') or has added it: this device then keeps its keys rather than leaving a ghost device,
     * and joins ('paired') or waits for the addition to finish ('approving').
     */
    async cancelDeviceRequest(): Promise<'cancelled' | 'paired' | 'approving'> {
      const pending = await store.loadPending();
      if (pending?.request) {
        try {
          await api.cancelDeviceRequest(pending.request.id);
        } catch (error) {
          const answer = pending.request.answer;
          if (error instanceof SyncApiError && error.status === 409 && answer) {
            if ((await joinIfAdded(pending, answer)) === 'paired') return 'paired';
            const view = await api.deviceRequest(pending.request.id).catch(() => null);
            if (view?.status === 'approving' || view?.status === 'approved') return 'approving';
          }
          // Offline, declined or expired: it closes on its own (an approval in between would show the
          // device in the list, where it can be removed).
        }
      }
      await store.savePending(null);
      return 'cancelled';
    },

    /**
     * Device of the account: the open requests. Answers the new ones with its own nonce (so the code can be
     * computed), and gives the code once the new device revealed its nonce.
     */
    async deviceRequests(): Promise<IncomingDeviceRequest[]> {
      const device = await linked();
      const own = encodeId(device.record.deviceId);
      return withSession(device, async token => {
        const out: IncomingDeviceRequest[] = [];
        for (const listed of await api.deviceRequests(token)) {
          let view = listed;
          if (view.status !== 'pending') continue;
          let mine = answered.get(view.id);
          if (!mine && !view.approver) {
            let record: DeviceRecord;
            try {
              record = decodeDeviceRecord(view.record);
            } catch {
              continue;
            }
            const nonce = random(REQUEST_NONCE_LENGTH);
            try {
              view = await api.answerDeviceRequest(token, view.id, encodeBinary(nonce));
            } catch (error) {
              if (error instanceof SyncApiError && error.status === 409) continue;
              throw error;
            }
            mine = { record, commitment: listed.commitment, nonce };
            answered.set(view.id, mine);
          }
          // Answered by another device, or by this one before the app restarted: not ours to approve.
          if (!mine || !view.approver || encodeId(view.approver.deviceId) !== own) continue;
          if (
            !mine.requesterNonce &&
            view.requesterNonce &&
            equalBytes(deviceRequestCommitment(view.requesterNonce), mine.commitment)
          ) {
            mine.requesterNonce = view.requesterNonce;
          }
          out.push({
            id: view.id,
            deviceId: encodeId(mine.record.deviceId),
            createdAt: view.createdAt,
            code: mine.requesterNonce
              ? deviceRequestCode({
                  record: mine.record,
                  accountId: device.accountId,
                  approverDeviceId: device.record.deviceId,
                  requesterNonce: mine.requesterNonce,
                  approverNonce: mine.nonce,
                })
              : null,
          });
        }
        return out;
      });
    },

    /** Device of the account, after the user saw the same code on both screens: adds the new device. */
    async approveDeviceRequest(id: string): Promise<void> {
      const mine = answered.get(id);
      if (!mine?.requesterNonce) throw new SyncClientError('not-ready');
      await addDevice(mine.record, { deviceRequest: id });
      answered.delete(id);
    },

    async declineDeviceRequest(id: string): Promise<void> {
      const device = await linked();
      await withSession(device, token => api.declineDeviceRequest(token, id));
      answered.delete(id);
    },

    /** New device: creates its keys and returns the content of the QR code to show (base64). */
    async createPairingOffer(): Promise<string> {
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      const { record, secrets } = newDevice();
      const secret = random(PAIRING_SECRET_LENGTH);
      await store.savePending({ record, secrets, secret });
      return encodeBinary(encodePairingOffer({ record, secret }));
    },

    /** Device already in the account: adds the device whose QR code was scanned, after user confirmation. */
    async approvePairing(offerText: string): Promise<{ deviceId: string }> {
      let offer;
      try {
        offer = decodePairingOffer(decodeBinary(offerText.trim(), 'pairing offer', 1024));
      } catch {
        throw new SyncClientError('invalid-data', 'this QR code is not a Moni pairing offer');
      }
      await addDevice(offer.record, { pairingSecret: offer.secret });
      return { deviceId: encodeId(offer.record.deviceId) };
    },

    /**
     * New device, after the other one approved: finds its account, checks that it was added by the device that
     * scanned its QR code (pairing confirmation), and opens the data key. "waiting" until the approval.
     */
    async completePairing(): Promise<'paired' | 'waiting'> {
      const pending = await store.loadPending();
      if (!pending) throw new SyncClientError('no-pending-pairing');
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      let accountId: Uint8Array;
      try {
        accountId = await login(pending.record, pending.secrets, null);
      } catch (error) {
        if (error instanceof SyncApiError && error.status === 404) return 'waiting';
        throw error;
      }
      const token = (session as { token: string }).token;
      const log = (await api.log(token, -1)).map(s => decodeBinary(s, 'statement'));
      const state = replayDeviceLog(log);
      if (!equalBytes(state.accountId, accountId)) throw new SyncClientError('account-mismatch');
      const entry = state.devices[deviceKey(pending.record.deviceId)];
      if (
        !entry?.active ||
        entry.addedBy !== 'device' ||
        !sameRecord(entry.record, pending.record)
      ) {
        throw new SyncClientError('not-added');
      }
      const confirmation = decodeBinary(await api.pairing(token), 'confirmation', 64);
      if (
        !checkPairingConfirmation(
          confirmation,
          pending.secret,
          accountId,
          state.hashes[entry.addedAtSeq],
        )
      ) {
        // Possibly an account made up by the server: forget these keys, pairing must start over.
        await store.savePending(null);
        session = null;
        throw new SyncClientError('pairing-mismatch');
      }
      const base = { accountId, record: pending.record, secrets: pending.secrets, dataKeys: {} };
      const dataKeys = await fetchKeys(token, base, state);
      await store.saveDevice({ ...base, log, dataKeys, synced: null });
      await store.savePending(null);
      return 'paired';
    },

    /**
     * Syncs the local budget (null on a device that has none yet): downloads the newest version if any, merges
     * it with the local changes (the server's version wins edit-edit conflicts, so devices converge), and
     * uploads the result when it differs. Retries when another device uploaded meanwhile.
     */
    async sync(local: BudgetState | null, today: Day): Promise<SyncResult> {
      const start = await linked();
      return withSession(start, async token => {
        let device = start;
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          const refreshed = await refresh(token, device);
          ({ device } = refreshed);
          let logState = refreshed.state;
          if (logState.rotationPending) {
            try {
              ({ device, state: logState } = await completeRotation(token, device, logState));
            } catch (error) {
              if (error instanceof SyncApiError && error.status === 409) continue;
              throw error;
            }
          }
          const head = await api.head(token);
          const synced = device.synced;
          if (
            synced &&
            (head.number < synced.number ||
              (head.number === synced.number && !equalBytes(head.hash, synced.hash)))
          ) {
            throw new SyncClientError('rollback', 'the server went back to an older version');
          }
          const remote =
            !synced || head.number > synced.number
              ? await download(token, device, logState, head, today)
              : null;
          const base = synced?.base ?? null;
          // The head was written with an older data key (rotation): it is written again with the new one.
          const headEpoch = remote ? remote.epoch : (synced?.epoch ?? 1);
          const stale = headEpoch < logState.epoch;

          let target: BudgetState;
          let conflicts: MergeConflict[] = [];
          if (remote === null) {
            if (!stale && (local === null || same(base, local))) {
              return {
                state: local ?? (base as BudgetState),
                conflicts,
                downloaded: false,
                uploaded: false,
                version: head.number,
              };
            }
            target = local ?? (base as BudgetState);
          } else if (local === null) {
            target = remote.budget;
          } else {
            const merged = mergeStates(base, local, remote.budget, { prefer: 'remote' });
            target = merged.state;
            conflicts = merged.conflicts;
          }

          if (remote !== null && !stale && same(target, remote.budget)) {
            device = {
              ...device,
              synced: {
                number: head.number,
                hash: head.hash,
                base: remote.budget,
                epoch: remote.epoch,
              },
            };
            await store.saveDevice(device);
            return {
              state: remote.budget,
              conflicts,
              downloaded: true,
              uploaded: false,
              version: head.number,
            };
          }

          const epoch = logState.epoch;
          const sealed = seal(
            device,
            device.dataKeys[epoch],
            epoch,
            head.number + 1,
            head.hash,
            target,
          );
          try {
            const stored = await api.putVersion(token, encodeBinary(sealed.bytes));
            if (stored.number !== head.number + 1 || !equalBytes(stored.hash, sealed.hash)) {
              throw new SyncClientError('invalid-data', 'unexpected answer to the upload');
            }
          } catch (error) {
            if (error instanceof SyncApiError && error.status === 409) continue;
            throw error;
          }
          device = {
            ...device,
            synced: { number: head.number + 1, hash: sealed.hash, base: target, epoch },
          };
          await store.saveDevice(device);
          return {
            state: target,
            conflicts,
            downloaded: remote !== null,
            uploaded: true,
            version: head.number + 1,
          };
        }
        throw new SyncClientError('busy');
      });
    },

    /** What this device knows, for display and tests. */
    async status() {
      const device = await store.loadDevice();
      if (!device) return { linked: false as const, pending: (await store.loadPending()) !== null };
      const state = replayDeviceLog(device.log);
      return {
        linked: true as const,
        accountId: encodeId(device.accountId),
        deviceId: encodeId(device.record.deviceId),
        devices: activeDevices(state).map(d => encodeId(d.deviceId)),
        epoch: state.epoch,
        version: device.synced?.number ?? null,
      };
    },
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
