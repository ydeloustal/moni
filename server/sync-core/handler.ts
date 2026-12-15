/**
 * Sync server rules, shared by the LOCAL dev server (server/sync-dev) and the Supabase Edge Function
 * (supabase/functions/sync). No I/O of its own: storage goes through a SyncRepository.
 *
 * The server stores opaque encrypted objects and checks everything it can WITHOUT any secret: the signed
 * device log, signatures of key wraps and versions, the version chain, device login. It can never read a
 * budget: it has no data key.
 *
 * With `requireUser`, every request comes with the id of a Moni user already authenticated by the caller
 * (Supabase Auth, second factor included), and a sync account belongs to exactly one user: a device of one
 * user can never log into, read or write another user's account.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  decodeBinary,
  decodeId,
  decodeInteger,
  decodeLogHead,
  decodeStringArray,
  encodeBinary,
  encodeId,
  isObject,
  ROUTES,
  WireFormatError,
  type ApiErrorCode,
  type ApiRequest,
  type ApiResponse,
} from '@/features/sync/domain/api';
import { authMessage, CHALLENGE_LENGTH, verifyAuth } from '@/features/sync/domain/crypto/auth';
import { equalBytes } from '@/features/sync/domain/crypto/bytes';
import { decodeDeviceRecord } from '@/features/sync/domain/crypto/deviceKeys';
import {
  DeviceLogError,
  parseStatement,
  replayDeviceLog,
  type DeviceLogState,
} from '@/features/sync/domain/crypto/deviceLog';
import { parseVersion, versionSignatureValid } from '@/features/sync/domain/crypto/envelope';
import { SyncFormatError } from '@/features/sync/domain/crypto/errors';
import {
  keyWrapSignatureValid,
  parseKeyWrap,
  RecipientKind,
  type ParsedKeyWrap,
} from '@/features/sync/domain/crypto/keyWrap';
import {
  deviceRequestCommitment,
  REQUEST_NONCE_LENGTH,
} from '@/features/sync/domain/crypto/deviceRequest';
import { PAIRING_CONFIRMATION_LENGTH } from '@/features/sync/domain/crypto/pairing';
import { parseRecoverySeal } from '@/features/sync/domain/crypto/recoverySeal';
import { parseRecoveryShare } from '@/features/sync/domain/crypto/recoveryShare';
import type { AccountSnapshot, StoredDeviceRequest, SyncRepository } from './repository';

// Re-exported so that scripts/sync-edge-shared.mjs copies it next to the handler for the Edge Function.
export { createAccountSecurity, type MfaAdmin, type RecoveryCodeStore } from './accountSecurity';

export interface SyncHandlerOptions {
  /** Signed by devices at login: a signature made for another server is useless here. */
  serverId: string;
  repository: SyncRepository;
  random: (length: number) => Uint8Array;
  /** Milliseconds. */
  now: () => number;
  /** True in production: every request must carry an authenticated user (see the module comment). */
  requireUser?: boolean;
  /** Encrypted versions kept per account (the head is always kept). */
  versionsKept?: number;
  sessionMs?: number;
  challengeMs?: number;
  /** How long a device request waits for an answer (default 10 min). */
  deviceRequestMs?: number;
  /**
   * How long an approving device holds its reservation of a request (default 1 min): if it never finishes
   * (function stopped), the request can be cancelled or approved again after that.
   */
  deviceRequestReservationMs?: number;
  /** Payment is out of scope: every account may upload unless told otherwise. */
  canUpload?: (accountId: string) => boolean | Promise<boolean>;
}

/** Who is calling, as established by the caller before the request reaches the handler. */
export interface RequestContext {
  userId?: string;
  /**
   * The caller's session may not read the password seal (Google session exempted from the TOTP of an
   * account that has one, accountSecurity.withholdsSeal): it is answered as withheld.
   */
  withholdSeal?: boolean;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode,
    detail?: string,
    extra?: Record<string, unknown>,
  ) {
    super(detail ?? code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

interface LoadedAccount extends AccountSnapshot {
  logState: DeviceLogState;
  parsedWraps: { bytes: Uint8Array; parsed: ParsedKeyWrap }[];
}

const ok = (body: unknown, status = 200): ApiResponse => ({ status, body });
const bad = (detail: string) => new HttpError(400, 'bad-request', detail);
const unauthorized = () => new HttpError(401, 'unauthorized');
const notFound = () => new HttpError(404, 'not-found');
const logHeadOf = (state: DeviceLogState) => ({
  seq: state.head.seq,
  hash: bytesToHex(state.head.hash),
});
const versionHeadOf = (account: AccountSnapshot) => ({
  number: account.head.number,
  hash: bytesToHex(account.head.hash),
});
/** Session tokens are stored hashed: a leaked table does not give working tokens. */
const sessionKey = (token: string) => bytesToHex(sha256(new TextEncoder().encode(token)));

function replay(log: Uint8Array[]): DeviceLogState {
  try {
    return replayDeviceLog(log);
  } catch (error) {
    if (error instanceof DeviceLogError) throw bad(`device log: ${error.code} at ${error.seq}`);
    throw error;
  }
}

function parseWrapOrThrow(bytes: Uint8Array): ParsedKeyWrap {
  try {
    return parseKeyWrap(bytes);
  } catch (error) {
    if (error instanceof SyncFormatError) throw bad('key wrap');
    throw error;
  }
}

/** Opaque to the server: only its structure and its account are checked. */
function parseSealOrThrow(bytes: Uint8Array, accountId: string): Uint8Array {
  try {
    if (bytesToHex(parseRecoverySeal(bytes).accountId) !== accountId) {
      throw bad('recovery seal for another account');
    }
    return bytes;
  } catch (error) {
    if (error instanceof SyncFormatError) throw bad('recovery seal');
    throw error;
  }
}

function decodeSeal(value: unknown, accountId: string): Uint8Array | null {
  if (value === null) return null;
  return parseSealOrThrow(decodeBinary(value, 'recovery seal', 1024), accountId);
}

/**
 * Recovery key shared under the data key of `epoch` (SYNC_PROTOCOLE § 17): opaque, only its structure, its
 * account and its epoch (the current one) are checked. A device trusts it only if it opens and matches the
 * recovery keys of the signed log.
 */
function decodeShare(value: unknown, accountId: string, epoch: number): Uint8Array {
  const bytes = decodeBinary(value, 'recovery share', 1024);
  try {
    const parsed = parseRecoveryShare(bytes);
    if (bytesToHex(parsed.accountId) !== accountId) throw bad('recovery share for another account');
    if (parsed.epoch !== epoch) throw bad('recovery share for another epoch');
    return bytes;
  } catch (error) {
    if (error instanceof SyncFormatError) throw bad('recovery share');
    throw error;
  }
}

/**
 * First epoch whose recovery wraps are for the recovery key now in force: after a CHANGE_RECOVERY, the
 * wraps of the earlier epochs belong to the old key (SYNC_PROTOCOLE § 9.3). Null while the rotation that
 * must follow a recovery change is missing.
 */
function recoveryEpochSince(log: Uint8Array[]): number | null {
  let since: number | null = 1;
  for (const bytes of log) {
    const { body } = parseStatement(bytes);
    if (body.kind === 'change-recovery') since = null;
    else if (body.kind === 'rotate-epoch' && since === null) since = body.epoch;
  }
  return since;
}

function parseVersionOrThrow(bytes: Uint8Array) {
  try {
    return parseVersion(bytes);
  } catch (error) {
    if (error instanceof SyncFormatError) throw bad('version');
    throw error;
  }
}

export function createSyncHandler(options: SyncHandlerOptions) {
  const repo = options.repository;
  const versionsKept = Math.max(1, options.versionsKept ?? 10);
  const sessionMs = options.sessionMs ?? 15 * 60 * 1000;
  const challengeMs = options.challengeMs ?? 60 * 1000;
  const deviceRequestMs = options.deviceRequestMs ?? 10 * 60 * 1000;
  const reservationMs = options.deviceRequestReservationMs ?? 60 * 1000;
  const MAX_OPEN_REQUESTS = 3;
  const canUpload = options.canUpload ?? (() => true);

  const isActive = (state: DeviceLogState, deviceId: string) =>
    state.devices[deviceId]?.active === true;

  /** The caller's user, mandatory with `requireUser`. */
  function userOf(context: RequestContext): string | null {
    if (options.requireUser && !context.userId) throw unauthorized();
    return context.userId ?? null;
  }

  /** With users, an account is only visible to its owner; otherwise it does not exist. */
  function ownedBy(account: AccountSnapshot | null, userId: string | null) {
    if (!account) return null;
    if (options.requireUser && account.userId !== userId) return null;
    return account;
  }

  async function load(id: string, userId: string | null): Promise<LoadedAccount | null> {
    const account = ownedBy(await repo.getAccount(id), userId);
    if (!account) return null;
    return {
      ...account,
      logState: account.logState ?? replay(account.log),
      parsedWraps: account.wraps.map(bytes => ({ bytes, parsed: parseWrapOrThrow(bytes) })),
    };
  }

  /** Wrap checks the server can do: right account, known epoch, sender = this device, valid signature. */
  function checkWrap(
    account: { id: string; logState: DeviceLogState },
    parsed: ParsedKeyWrap,
    senderId: string,
  ) {
    const { header } = parsed;
    const state = account.logState;
    if (bytesToHex(header.accountId) !== account.id) throw bad('key wrap for another account');
    if (!state.epochs[header.epoch]) throw bad('key wrap for an unknown epoch');
    if (bytesToHex(header.senderDeviceId) !== senderId) throw bad('key wrap from another device');
    if (header.recipientKind === RecipientKind.Device) {
      if (!state.devices[bytesToHex(header.recipientId)]?.active) {
        throw bad('key wrap for an inactive device');
      }
    }
    const sender = state.devices[senderId];
    if (!sender || !keyWrapSignatureValid(parsed, sender.record.signPublic)) {
      throw bad('key wrap signature');
    }
  }

  async function authenticate(request: ApiRequest, userId: string | null) {
    const key = request.token ? sessionKey(request.token) : null;
    const session = key ? await repo.getSession(key) : null;
    if (!key || !session || session.expiresAt <= options.now()) {
      if (key && session) await repo.deleteSession(key);
      throw unauthorized();
    }
    const account = await load(session.accountId, userId);
    // A revoked device loses its sessions at once; a session never crosses users.
    if (!account || !isActive(account.logState, session.deviceId)) {
      await repo.deleteSession(key);
      throw unauthorized();
    }
    return { account, deviceId: session.deviceId };
  }

  async function createAccount(body: Record<string, unknown>, userId: string | null) {
    const genesis = decodeBinary(body.genesis, 'genesis');
    const wrapBytes = decodeBinary(body.recoveryWrap, 'recovery wrap');
    const versionBytes = decodeBinary(body.version, 'version');
    const logState = replay([genesis]);
    const id = bytesToHex(logState.accountId);
    const [first] = Object.keys(logState.devices);
    if (userId && (await repo.accountIdForUser(userId))) {
      throw new HttpError(409, 'conflict', 'user already has an account');
    }

    const wrap = parseWrapOrThrow(wrapBytes);
    checkWrap({ id, logState }, wrap, first);
    if (wrap.header.recipientKind !== RecipientKind.Recovery || wrap.header.epoch !== 1) {
      throw bad('the first wrap must be for the recovery key, epoch 1');
    }

    const version = parseVersionOrThrow(versionBytes);
    const { header } = version;
    if (
      bytesToHex(header.accountId) !== id ||
      header.epoch !== 1 ||
      header.versionNumber !== 1 ||
      bytesToHex(header.authorDeviceId) !== first ||
      !versionSignatureValid(version, logState.devices[first].record.signPublic)
    ) {
      throw bad('version 1');
    }

    const recoverySeal = body.recoverySeal === undefined ? null : decodeSeal(body.recoverySeal, id);
    const recoveryShare =
      body.recoveryShare === undefined ? null : decodeShare(body.recoveryShare, id, 1);
    const account: AccountSnapshot = {
      id,
      userId,
      log: [genesis],
      wraps: [wrapBytes],
      confirmations: new Map(),
      head: { number: 1, hash: version.hash },
      recoverySeal,
      recoveryShare,
    };
    const result = await repo.createAccount({
      account,
      logState,
      firstDevice: first,
      version: versionBytes,
    });
    if (result === 'conflict') throw new HttpError(409, 'conflict', 'account exists');
    return ok(
      { accountId: id, logHead: logHeadOf(logState), versionHead: versionHeadOf(account) },
      201,
    );
  }

  /** A signed-in user's own account, so that a new device can choose between creating and recovering. */
  async function accountStatus(userId: string | null, withholdSeal = false) {
    if (!userId) throw new HttpError(403, 'forbidden', 'needs a signed-in user');
    const accountId = await repo.accountIdForUser(userId);
    const account = accountId ? await load(accountId, userId) : null;
    if (!account) {
      return ok({ accountId: null, logHead: null, statements: [], recoverySeal: null });
    }
    return ok({
      accountId: account.id,
      logHead: logHeadOf(account.logState),
      statements: account.log.map(encodeBinary),
      recoverySeal:
        account.recoverySeal && !withholdSeal ? encodeBinary(account.recoverySeal) : null,
      ...(withholdSeal ? { sealWithheld: true } : {}),
    });
  }

  /** The signed-in user's account, or 404. */
  async function ownAccount(userId: string | null): Promise<LoadedAccount> {
    if (!userId) throw new HttpError(403, 'forbidden', 'needs a signed-in user');
    const accountId = await repo.accountIdForUser(userId);
    const account = accountId ? await load(accountId, userId) : null;
    if (!account) throw notFound();
    return account;
  }

  async function challenge(body: Record<string, unknown>, userId: string | null) {
    const deviceId = encodeId(decodeId(body.deviceId, 'device id'));
    const accountId = await repo.accountIdForDevice(deviceId);
    const account = accountId ? await load(accountId, userId) : null;
    // Same answer for an unknown device, a revoked one and another user's.
    if (!account || !isActive(account.logState, deviceId)) throw notFound();
    const value = options.random(CHALLENGE_LENGTH);
    const expiresAt = options.now() + challengeMs;
    await repo.saveChallenge(bytesToHex(value), {
      deviceId,
      accountId: account.id,
      expiresAt,
    });
    return ok({
      accountId: account.id,
      serverId: options.serverId,
      challenge: encodeBinary(value),
      expiresAt,
    });
  }

  async function session(body: Record<string, unknown>, userId: string | null) {
    const deviceId = encodeId(decodeId(body.deviceId, 'device id'));
    const value = decodeBinary(body.challenge, 'challenge', 64);
    const signature = decodeBinary(body.signature, 'signature', 128);
    const pending = await repo.takeChallenge(bytesToHex(value));
    if (!pending || pending.deviceId !== deviceId || pending.expiresAt <= options.now()) {
      throw unauthorized();
    }
    const account = await load(pending.accountId, userId);
    if (!account || !isActive(account.logState, deviceId)) throw unauthorized();
    const message = authMessage(
      account.logState.accountId,
      decodeId(deviceId, 'device id'),
      options.serverId,
      value,
    );
    const signPublic = account.logState.devices[deviceId].record.signPublic;
    if (!verifyAuth(signature, message, signPublic)) throw unauthorized();
    const token = bytesToHex(options.random(32));
    const expiresAt = options.now() + sessionMs;
    await repo.saveSession(sessionKey(token), { accountId: account.id, deviceId, expiresAt });
    return ok({ token, expiresAt });
  }

  function getLog(account: LoadedAccount, query: URLSearchParams) {
    const after = query.has('after') ? Number(query.get('after')) : -1;
    if (!Number.isSafeInteger(after) || after < -1) throw bad('after');
    return ok({ statements: account.log.slice(after + 1).map(encodeBinary) });
  }

  async function appendLog(
    account: LoadedAccount,
    deviceId: string,
    body: Record<string, unknown>,
  ) {
    const expected = decodeLogHead(body.expectedHead);
    const head = account.logState.head;
    const moved = () =>
      new HttpError(409, 'conflict', 'log moved', { logHead: logHeadOf(account.logState) });
    if (expected.seq !== head.seq || !equalBytes(expected.hash, head.hash)) throw moved();
    const statements = decodeStringArray(body.statements, 'statements', 50).map(s =>
      decodeBinary(s, 'statement'),
    );
    if (statements.length === 0) throw bad('no statement');
    const added: string[] = [];
    let changesRecovery = false;
    let rotates = false;
    for (const bytes of statements) {
      const statement = parseStatement(bytes);
      if (statement.body.kind === 'change-recovery') changesRecovery = true;
      if (statement.body.kind === 'rotate-epoch') rotates = true;
      // Recovery-signed statements go through POST /v0/recovery only.
      if (
        statement.signer.kind !== 'device' ||
        bytesToHex(statement.signer.deviceId) !== deviceId
      ) {
        throw new HttpError(403, 'forbidden', 'statement signed by another device');
      }
      if (statement.body.kind === 'add-device') {
        const newId = bytesToHex(statement.body.device.deviceId);
        const owner = await repo.accountIdForDevice(newId);
        if (owner !== null && owner !== account.id) {
          throw new HttpError(409, 'conflict', 'device belongs to another account');
        }
        added.push(newId);
      }
    }
    const logState = replay([...account.log, ...statements]);

    const wraps = decodeStringArray(body.wraps, 'wraps', 100).map(s => {
      const bytes = decodeBinary(s, 'key wrap');
      checkWrap({ id: account.id, logState }, parseWrapOrThrow(bytes), deviceId);
      return bytes;
    });

    const confirmations = new Map<string, Uint8Array>();
    const pairing = Array.isArray(body.pairing) ? body.pairing : [];
    for (const item of pairing) {
      if (!isObject(item)) throw bad('pairing');
      const target = encodeId(decodeId(item.deviceId, 'pairing device'));
      const confirmation = decodeBinary(item.confirmation, 'confirmation', 64);
      if (!added.includes(target) || confirmation.length !== PAIRING_CONFIRMATION_LENGTH) {
        throw bad('pairing confirmation');
      }
      confirmations.set(target, confirmation);
    }

    // The seal holds the recovery key: it changes with it, and only with it.
    let recoverySeal: Uint8Array | null | undefined;
    if (changesRecovery) recoverySeal = decodeSeal(body.recoverySeal ?? null, account.id);
    else if (body.recoverySeal !== undefined) throw bad('recovery seal without recovery change');

    // The shared recovery key follows the epochs: a new one comes with a rotation only, for the new epoch.
    // A recovery change without a new block deletes the old one (it holds the old key).
    let recoveryShare: Uint8Array | null | undefined;
    if (body.recoveryShare !== undefined) {
      if (!rotates || logState.rotationPending) throw bad('recovery share without rotation');
      recoveryShare = decodeShare(body.recoveryShare, account.id, logState.epoch);
    } else if (changesRecovery) recoveryShare = null;

    let request: StoredDeviceRequest | null = null;
    if (body.deviceRequest !== undefined) {
      request = await openRequest(body.deviceRequest, account.id);
      // Cancelled or declined meanwhile: like an expired request.
      if (request.status !== 'pending') throw notFound();
      if (
        request.approver?.deviceId !== deviceId ||
        !request.requesterNonce ||
        !added.includes(request.deviceId)
      ) {
        throw bad('these statements do not approve this device request');
      }
    }

    // The request is reserved first ('approving', conditional write): a cancellation can no longer slip in
    // between this check and the append. The reservation lapses after `reservationMs` if this call never
    // finishes; it is put back to 'pending' only when the append was certainly not committed.
    let reserved: StoredDeviceRequest | null = null;
    if (request) {
      reserved = { ...request, status: 'approving', reservedAt: options.now() };
      if (!(await cas(reserved, request))) throw notFound();
    }
    const change = {
      statements,
      wraps,
      confirmations,
      newDevices: added,
      logState,
      recoverySeal,
      recoveryShare,
    };
    let written: boolean;
    try {
      written = await repo.appendLog(account.id, head.seq, change);
    } catch (error) {
      // An error after the commit (connection lost while answering): the log tells.
      written = await committed(account.id, head.seq, statements[0]).catch(() => false);
      if (!written) {
        if (request && reserved)
          await repo.updateDeviceRequest(request, reserved).catch(() => false);
        throw error;
      }
    }
    if (request && reserved) {
      await repo.updateDeviceRequest(
        written ? { ...request, status: 'approved', reservedAt: null } : request,
        reserved,
      );
    }
    if (!written) throw moved();
    return ok({ logHead: logHeadOf(logState) });
  }

  /* ---------- device requests (SYNC_PROTOCOLE § 16) ---------- */

  const requestView = (r: StoredDeviceRequest) => ({
    id: r.id,
    accountId: r.accountId,
    record: encodeBinary(r.record),
    commitment: encodeBinary(r.commitment),
    status: r.status,
    approver: r.approver
      ? { deviceId: r.approver.deviceId, nonce: encodeBinary(r.approver.nonce) }
      : null,
    requesterNonce: r.requesterNonce ? encodeBinary(r.requesterNonce) : null,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
  });

  /** Another answer changed the request at the same moment (compare-and-set lost). */
  const changed = () => new HttpError(409, 'conflict', 'request changed');

  /** The stored version of each request as seen (`live`), the one a conditional write must match. */
  const storedOf = new WeakMap<StoredDeviceRequest, StoredDeviceRequest>();

  /** A request as it stands now: a lapsed reservation ('approving' for too long) is 'pending' again. */
  function live(stored: StoredDeviceRequest): StoredDeviceRequest {
    if (stored.status !== 'approving' || (stored.reservedAt ?? 0) + reservationMs > options.now()) {
      return stored;
    }
    const settled = { ...stored, status: 'pending' as const, reservedAt: null };
    storedOf.set(settled, stored);
    return settled;
  }

  /** Conditional write of `next` over the stored version `current` was read from. */
  const cas = (next: StoredDeviceRequest, current: StoredDeviceRequest) =>
    repo.updateDeviceRequest(next, storedOf.get(current) ?? current);

  /** True when the log holds `statement` right after `headSeq` (the append was committed). */
  async function committed(accountId: string, headSeq: number, statement: Uint8Array) {
    const after = await repo.getAccount(accountId);
    const next = after?.log[headSeq + 1];
    return !!next && equalBytes(next, statement);
  }

  /** A live request of this account; expired, unknown or another account's: 404. */
  async function openRequest(value: unknown, accountId: string): Promise<StoredDeviceRequest> {
    const id = encodeId(decodeId(value, 'request id'));
    const request = await repo.getDeviceRequest(id);
    if (!request || request.accountId !== accountId || request.expiresAt <= options.now()) {
      throw notFound();
    }
    return live(request);
  }

  async function createDeviceRequest(body: Record<string, unknown>, userId: string | null) {
    const account = await ownAccount(userId);
    const recordBytes = decodeBinary(body.record, 'device record', 512);
    let record;
    try {
      record = decodeDeviceRecord(recordBytes);
    } catch (error) {
      if (error instanceof SyncFormatError) throw bad('device record');
      throw error;
    }
    const commitment = decodeBinary(body.commitment, 'commitment', 64);
    if (commitment.length !== 32) throw bad('commitment');
    const deviceId = encodeId(record.deviceId);
    if ((await repo.accountIdForDevice(deviceId)) !== null) {
      throw new HttpError(409, 'conflict', 'device exists');
    }
    const now = options.now();
    const open = (await repo.listDeviceRequests(account.id))
      .map(live)
      .filter(r => r.status === 'pending' && r.expiresAt > now);
    if (open.length >= MAX_OPEN_REQUESTS) {
      throw new HttpError(409, 'conflict', 'too many open device requests');
    }
    const request: StoredDeviceRequest = {
      id: encodeId(options.random(16)),
      accountId: account.id,
      deviceId,
      record: recordBytes,
      commitment,
      status: 'pending',
      approver: null,
      requesterNonce: null,
      reservedAt: null,
      createdAt: now,
      expiresAt: now + deviceRequestMs,
    };
    await repo.saveDeviceRequest(request);
    return ok(requestView(request), 201);
  }

  async function requesterAction(
    id: string,
    action: string | undefined,
    body: Record<string, unknown>,
    userId: string | null,
  ) {
    const account = await ownAccount(userId);
    const request = await openRequest(id, account.id);
    if (action === undefined) return ok(requestView(request));
    if (action === 'cancel') {
      // The new device gives up: the request closes for every device of the account.
      if (request.status !== 'pending') throw new HttpError(409, 'conflict', 'request closed');
      const cancelled = { ...request, status: 'declined' as const };
      if (!(await cas(cancelled, request))) throw changed();
      return ok(requestView(cancelled));
    }
    if (action !== 'reveal') throw notFound();
    const nonce = decodeBinary(body.nonce, 'nonce', 64);
    if (nonce.length !== REQUEST_NONCE_LENGTH) throw bad('nonce');
    // Commit-then-reveal: the nonce is revealed only once the approver's nonce is fixed.
    if (request.status !== 'pending' || !request.approver || request.requesterNonce) {
      throw new HttpError(409, 'conflict', 'not waiting for the nonce');
    }
    if (!equalBytes(deviceRequestCommitment(nonce), request.commitment)) {
      throw bad('nonce does not match the commitment');
    }
    const revealed = { ...request, requesterNonce: nonce };
    if (!(await cas(revealed, request))) throw changed();
    return ok(requestView(revealed));
  }

  async function approverAction(
    account: LoadedAccount,
    deviceId: string,
    id: string,
    action: string | undefined,
    body: Record<string, unknown>,
  ) {
    const request = await openRequest(id, account.id);
    if (request.status !== 'pending') throw new HttpError(409, 'conflict', 'request closed');
    if (action === 'answer') {
      const nonce = decodeBinary(body.nonce, 'nonce', 64);
      if (nonce.length !== REQUEST_NONCE_LENGTH) throw bad('nonce');
      if (request.approver) throw new HttpError(409, 'conflict', 'already answered');
      const answered = { ...request, approver: { deviceId, nonce } };
      if (!(await cas(answered, request))) throw changed();
      return ok(requestView(answered));
    }
    if (action === 'decline') {
      const declined = { ...request, status: 'declined' as const };
      if (!(await cas(declined, request))) throw changed();
      return ok(requestView(declined));
    }
    throw notFound();
  }

  async function putRecoverySeal(account: LoadedAccount, body: Record<string, unknown>) {
    // Conditional on the log head (M1): a seal prepared before a recovery change (revocation meanwhile)
    // would hold the old key; it is refused, the device reads the log again.
    const expected = decodeLogHead(body.expectedHead);
    const state = account.logState;
    const moved = () => new HttpError(409, 'conflict', 'log moved', { logHead: logHeadOf(state) });
    if (expected.seq !== state.head.seq || !equalBytes(expected.hash, state.head.hash))
      throw moved();
    if (state.rotationPending) {
      throw new HttpError(409, 'conflict', 'recovery change in progress');
    }
    const seal = decodeSeal(body.seal, account.id);
    if (!(await repo.setRecoverySeal(account.id, state.head.seq, seal))) throw moved();
    return ok({ saved: true });
  }

  /** Shares the recovery key in force under the current data key, unless the log moved meanwhile (§ 17). */
  async function putRecoveryShare(account: LoadedAccount, body: Record<string, unknown>) {
    const expected = decodeLogHead(body.expectedHead);
    const state = account.logState;
    const moved = () => new HttpError(409, 'conflict', 'log moved', { logHead: logHeadOf(state) });
    if (expected.seq !== state.head.seq || !equalBytes(expected.hash, state.head.hash)) {
      throw moved();
    }
    if (state.rotationPending) throw new HttpError(409, 'conflict', 'rotation in progress');
    const share = decodeShare(body.share, account.id, state.epoch);
    if (!(await repo.setRecoveryShare(account.id, state.head.seq, share))) throw moved();
    return ok({ saved: true });
  }

  /**
   * New device through the recovery code (SYNC_PROTOCOLE § 9.3). Only for an authenticated user, on their
   * own account: the statements must all be signed with the account's recovery key, the first one adding
   * the new device. The answer carries the recovery key wraps, which only the recovery key can open.
   *
   * Not yet implemented from § 9.3: the delay before access and the warning to the other devices. The
   * second factor required by Supabase Auth limits the risk meanwhile (docs/SYNC_PROTOTYPE.md).
   */
  async function recover(body: Record<string, unknown>, userId: string | null) {
    if (!userId) throw new HttpError(403, 'forbidden', 'recovery needs a signed-in user');
    const accountId = await repo.accountIdForUser(userId);
    const account = accountId ? await load(accountId, userId) : null;
    if (!account) throw notFound();
    const expected = decodeLogHead(body.expectedHead);
    const head = account.logState.head;
    const moved = () =>
      new HttpError(409, 'conflict', 'log moved', { logHead: logHeadOf(account.logState) });
    if (expected.seq !== head.seq || !equalBytes(expected.hash, head.hash)) throw moved();

    const statements = decodeStringArray(body.statements, 'statements', 50).map(s =>
      decodeBinary(s, 'statement'),
    );
    const added: string[] = [];
    statements.forEach((bytes, index) => {
      const statement = parseStatement(bytes);
      if (statement.signer.kind !== 'recovery') {
        throw new HttpError(403, 'forbidden', 'recovery statements must be signed by recovery');
      }
      if (index === 0 && statement.body.kind !== 'recovery-add-device') {
        throw bad('the first recovery statement must add the new device');
      }
      if (statement.body.kind === 'recovery-add-device') {
        added.push(bytesToHex(statement.body.device.deviceId));
      } else if (statement.body.kind !== 'revoke-device') {
        throw bad('only recovery-add-device and revoke-device are accepted here');
      }
    });
    if (added.length !== 1) throw bad('exactly one new device');
    if ((await repo.accountIdForDevice(added[0])) !== null) {
      throw new HttpError(409, 'conflict', 'device exists');
    }
    // Replay checks every signature against the account's recovery key.
    const logState = replay([...account.log, ...statements]);
    const written = await repo.appendLog(account.id, head.seq, {
      statements,
      wraps: [],
      confirmations: new Map(),
      newDevices: added,
      logState,
    });
    if (!written) throw moved();
    // Only the wraps made for the recovery key in force: the older ones belong to a replaced code.
    const since = recoveryEpochSince(account.log);
    const recoveryWraps = account.parsedWraps
      .filter(
        w =>
          w.parsed.header.recipientKind === RecipientKind.Recovery &&
          since !== null &&
          w.parsed.header.epoch >= since,
      )
      .map(w => encodeBinary(w.bytes));
    return ok({ accountId: account.id, logHead: logHeadOf(logState), recoveryWraps }, 201);
  }

  async function putVersion(
    account: LoadedAccount,
    deviceId: string,
    body: Record<string, unknown>,
  ) {
    const bytes = decodeBinary(body.version, 'version');
    const version = parseVersionOrThrow(bytes);
    const { header } = version;
    const state = account.logState;
    const moved = () =>
      new HttpError(409, 'conflict', 'version moved', { versionHead: versionHeadOf(account) });
    if (bytesToHex(header.accountId) !== account.id) throw bad('version for another account');
    if (bytesToHex(header.authorDeviceId) !== deviceId) {
      throw new HttpError(403, 'forbidden', 'version written by another device');
    }
    if (!versionSignatureValid(version, state.devices[deviceId].record.signPublic)) {
      throw bad('version signature');
    }
    if (header.epoch !== state.epoch || state.rotationPending) {
      throw new HttpError(409, 'conflict', 'epoch', { versionHead: versionHeadOf(account) });
    }
    if (
      header.versionNumber !== account.head.number + 1 ||
      !equalBytes(header.parentHash, account.head.hash)
    ) {
      throw moved();
    }
    if (!(await canUpload(account.id))) throw new HttpError(402, 'payment-required');
    const written = await repo.putVersion(
      account.id,
      account.head.number,
      { number: header.versionNumber, hash: version.hash, bytes },
      versionsKept,
    );
    if (!written) throw moved();
    return ok(
      { versionHead: { number: header.versionNumber, hash: bytesToHex(version.hash) } },
      201,
    );
  }

  async function route(request: ApiRequest, context: RequestContext): Promise<ApiResponse> {
    const url = new URL(request.path, 'http://sync.invalid');
    const body = isObject(request.body) ? request.body : {};
    const key = `${request.method} ${url.pathname}`;
    const userId = userOf(context);

    if (key === `POST ${ROUTES.createAccount}`) return createAccount(body, userId);
    if (key === `GET ${ROUTES.accountStatus}`) {
      return accountStatus(userId, context.withholdSeal === true);
    }
    if (key === `POST ${ROUTES.challenge}`) return challenge(body, userId);
    if (key === `POST ${ROUTES.session}`) return session(body, userId);
    if (key === `POST ${ROUTES.recovery}`) return recover(body, userId);
    if (key === `POST ${ROUTES.deviceRequests}`) return createDeviceRequest(body, userId);
    const requestMatch = url.pathname.match(
      new RegExp(`^${ROUTES.deviceRequests}/([^/]+)(?:/([a-z]+))?$`),
    );
    if (
      requestMatch &&
      (request.method === 'GET' || requestMatch[2] === 'reveal' || requestMatch[2] === 'cancel')
    ) {
      if (request.method === 'GET' && requestMatch[2] !== undefined) throw notFound();
      return requesterAction(requestMatch[1], requestMatch[2], body, userId);
    }

    const { account, deviceId } = await authenticate(request, userId);
    if (key === `GET ${ROUTES.deviceRequests}`) {
      const now = options.now();
      const open = (await repo.listDeviceRequests(account.id))
        .map(live)
        .filter(r => r.status === 'pending' && r.expiresAt > now);
      return ok({ requests: open.map(requestView) });
    }
    if (requestMatch && request.method === 'POST') {
      return approverAction(account, deviceId, requestMatch[1], requestMatch[2], body);
    }
    if (key === `POST ${ROUTES.recoverySeal}`) return putRecoverySeal(account, body);
    if (key === `GET ${ROUTES.recoveryShare}`) {
      // Both locks of the recovery key the account's devices may have to read or put back.
      return ok({
        share: account.recoveryShare ? encodeBinary(account.recoveryShare) : null,
        seal:
          account.recoverySeal && !context.withholdSeal ? encodeBinary(account.recoverySeal) : null,
        ...(context.withholdSeal ? { sealWithheld: true } : {}),
      });
    }
    if (key === `POST ${ROUTES.recoveryShare}`) return putRecoveryShare(account, body);
    if (key === `GET ${ROUTES.log}`) return getLog(account, url.searchParams);
    if (key === `POST ${ROUTES.log}`) return appendLog(account, deviceId, body);
    if (key === `GET ${ROUTES.wraps}`) {
      const mine = account.parsedWraps.filter(
        w =>
          w.parsed.header.recipientKind === RecipientKind.Device &&
          bytesToHex(w.parsed.header.recipientId) === deviceId,
      );
      return ok({ wraps: mine.map(w => encodeBinary(w.bytes)) });
    }
    if (key === `GET ${ROUTES.pairing}`) {
      const confirmation = account.confirmations.get(deviceId);
      if (!confirmation) throw notFound();
      return ok({ confirmation: encodeBinary(confirmation) });
    }
    if (key === `GET ${ROUTES.head}`) return ok({ version: versionHeadOf(account) });
    if (key === `POST ${ROUTES.versions}`) return putVersion(account, deviceId, body);
    if (request.method === 'GET' && url.pathname.startsWith(`${ROUTES.versions}/`)) {
      const number = decodeInteger(Number(url.pathname.slice(ROUTES.versions.length + 1)), 'n', 1);
      const bytes = await repo.getVersion(account.id, number);
      if (!bytes) throw notFound();
      return ok({ version: encodeBinary(bytes) });
    }
    throw notFound();
  }

  async function handle(request: ApiRequest, context: RequestContext = {}): Promise<ApiResponse> {
    try {
      return await route(request, context);
    } catch (error) {
      if (error instanceof HttpError) {
        return {
          status: error.status,
          body: { error: error.code, detail: error.message, ...error.extra },
        };
      }
      if (
        error instanceof WireFormatError ||
        error instanceof SyncFormatError ||
        error instanceof DeviceLogError
      ) {
        return { status: 400, body: { error: 'bad-request', detail: error.message } };
      }
      return { status: 500, body: { error: 'bad-request', detail: 'internal error' } };
    }
  }

  return { handle, serverId: options.serverId };
}

export type SyncHandler = ReturnType<typeof createSyncHandler>;
