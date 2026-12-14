/**
 * Device side of the sync: Moni account creation, pairing of a second device by QR code, and sync of the
 * budget (download, three-way merge, upload). Talks to the server through a SyncTransport only and checks
 * every answer cryptographically (docs/SYNC_PROTOCOLE.md, docs/SYNC_PROTOTYPE.md).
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
  decodePairingOffer,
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
} from '../domain/crypto/deviceLog';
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
} from '../domain/crypto/recoveryCode';
import { mergeStates, same, type MergeConflict } from '../domain/merge';
import { createApiClient, SyncApiError } from './apiClient';
import type { LinkedDevice, SyncStore } from './syncStore';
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
  | 'busy';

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

const MAX_ATTEMPTS = 3;
const SESSION_MARGIN_MS = 30_000;

const sameRecord = (a: DeviceRecord, b: DeviceRecord) =>
  equalBytes(a.deviceId, b.deviceId) &&
  equalBytes(a.signPublic, b.signPublic) &&
  equalBytes(a.kemPublic, b.kemPublic) &&
  a.maxFormat === b.maxFormat;

export function createSyncClient(options: SyncClientOptions) {
  if (options.acknowledge !== DRAFT_PROTOCOL_ACK) {
    throw new Error('The sync protocol is a draft: fictitious data only (docs/SYNC_PROTOTYPE.md).');
  }
  const { store, random } = options;
  const api = createApiClient(options.transport);
  let session: { token: string; deviceId: string; expiresAt: number } | null = null;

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
  ): Promise<BudgetState> {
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
    return budget;
  }

  return {
    /** First device: creates the Moni account. The recovery code is returned once and never stored. */
    async createAccount(
      initial: BudgetState,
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
        synced: { number: 1, hash: version.hash, base: initial },
      });
      return { accountId: encodeId(accountId), recoveryCode: encodeRecoveryCode(recoveryKey) };
    },

    /**
     * New device of a signed-in user, without any other device at hand: joins the user's account with the
     * recovery code (SYNC_PROTOCOLE § 9.3). The code never leaves the device: it signs the statement adding
     * this device and opens the data key wrapped for it. Production server only (it needs a signed-in user).
     */
    async restoreWithRecoveryCode(code: string): Promise<{ accountId: string }> {
      if (await store.loadDevice()) throw new SyncClientError('already-linked');
      let recovery;
      try {
        recovery = deriveRecoveryKeys(decodeRecoveryCode(code));
      } catch {
        throw new SyncClientError('wrong-recovery-code');
      }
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
          dataKeys[header.epoch] = unwrapDataKey(bytes, {
            accountId,
            epoch: header.epoch,
            recipientKind: RecipientKind.Recovery,
            recipientId: ZERO_ID,
            senderSignPublic: authorKeyFor(next, header.epoch, header.senderDeviceId),
            commitment: info.commitment,
            recipientKemSecret: recovery.kemSecret,
          });
        }
        if (!dataKeys[next.epoch]) throw new SyncClientError('missing-key', `epoch ${next.epoch}`);
        await store.saveDevice({
          accountId,
          record,
          secrets,
          log: nextLog,
          dataKeys,
          synced: null,
        });
        return { accountId: current.accountId };
      }
      throw new SyncClientError('busy');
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
      let device = await linked();
      await withSession(device, async token => {
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          const refreshed = await refresh(token, device);
          device = refreshed.device;
          const { state } = refreshed;
          if (state.devices[deviceKey(offer.record.deviceId)]) {
            throw new SyncClientError('already-in-account');
          }
          const statement = signStatement(
            {
              ...nextPosition(state),
              createdAt: seconds(),
              signer: { kind: 'device', deviceId: device.record.deviceId },
              body: { kind: 'add-device', device: offer.record },
            },
            device.secrets.signSecret,
            random(32),
          );
          const wrap = wrapDataKey({
            header: {
              accountId: device.accountId,
              epoch: state.epoch,
              recipientKind: RecipientKind.Device,
              recipientId: offer.record.deviceId,
              senderDeviceId: device.record.deviceId,
            },
            dataKey: device.dataKeys[state.epoch],
            recipientKemPublic: offer.record.kemPublic,
            senderSignSecret: device.secrets.signSecret,
            ephemeralSeed: random(32),
            signatureEntropy: random(32),
          });
          const confirmation = pairingConfirmation(
            offer.secret,
            device.accountId,
            parseStatement(statement).hash,
          );
          try {
            await api.appendLog(token, {
              statements: [encodeBinary(statement)],
              wraps: [encodeBinary(wrap)],
              pairing: [
                {
                  deviceId: encodeId(offer.record.deviceId),
                  confirmation: encodeBinary(confirmation),
                },
              ],
              expectedHead: { seq: state.head.seq, hash: bytesToHex(state.head.hash) },
            });
          } catch (error) {
            if (error instanceof SyncApiError && error.status === 409) continue;
            throw error;
          }
          // Kept only if the log, with this statement, still replays.
          const log = [...device.log, statement];
          replayDeviceLog(log);
          device = { ...device, log };
          await store.saveDevice(device);
          return;
        }
        throw new SyncClientError('busy');
      });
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
      let device = await linked();
      return withSession(device, async token => {
        for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
          const refreshed = await refresh(token, device);
          device = refreshed.device;
          const logState = refreshed.state;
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

          let target: BudgetState;
          let conflicts: MergeConflict[] = [];
          if (remote === null) {
            if (local === null || same(base, local)) {
              return {
                state: local ?? (base as BudgetState),
                conflicts,
                downloaded: false,
                uploaded: false,
                version: head.number,
              };
            }
            target = local;
          } else if (local === null) {
            target = remote;
          } else {
            const merged = mergeStates(base, local, remote, { prefer: 'remote' });
            target = merged.state;
            conflicts = merged.conflicts;
          }

          if (remote !== null && same(target, remote)) {
            device = { ...device, synced: { number: head.number, hash: head.hash, base: remote } };
            await store.saveDevice(device);
            return {
              state: remote,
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
            synced: { number: head.number + 1, hash: sealed.hash, base: target },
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
