/**
 * LOCAL DEVELOPMENT sync server (docs/SYNC_PROTOTYPE.md). Never deployed, in memory only, fictitious data
 * only: the format 1 protocol is a draft until its cryptographic review.
 *
 * This module is the request handler, without any I/O: http.ts plugs it into node:http, tests call it
 * directly. It stores opaque encrypted objects and checks everything it can WITHOUT any secret: the signed
 * device log, signatures of key wraps and versions, the version chain, device login. It can never read a
 * budget: it has no data key.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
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
import { PAIRING_CONFIRMATION_LENGTH } from '@/features/sync/domain/crypto/pairing';

export interface DevServerOptions {
  /** Signed by devices at login: a signature made for another server is useless here. */
  serverId: string;
  random: (length: number) => Uint8Array;
  /** Milliseconds. */
  now: () => number;
  /** Encrypted versions kept per account (the head is always kept). */
  versionsKept?: number;
  sessionMs?: number;
  challengeMs?: number;
  /** Payment is out of scope: the dev server lets every account upload unless told otherwise. */
  canUpload?: (accountId: string) => boolean;
}

interface StoredWrap {
  bytes: Uint8Array;
  parsed: ParsedKeyWrap;
}

export interface DevAccount {
  id: string;
  log: Uint8Array[];
  logState: DeviceLogState;
  wraps: StoredWrap[];
  /** Pairing confirmations, by hex device id. */
  confirmations: Map<string, Uint8Array>;
  versions: Map<number, Uint8Array>;
  head: { number: number; hash: Uint8Array };
}

interface Session {
  accountId: string;
  deviceId: string;
  expiresAt: number;
}

export interface DevStore {
  accounts: Map<string, DevAccount>;
  /** Hex device id → hex account id. */
  devices: Map<string, string>;
  challenges: Map<string, { deviceId: string; accountId: string; expiresAt: number }>;
  sessions: Map<string, Session>;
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

const ok = (body: unknown, status = 200): ApiResponse => ({ status, body });
const bad = (detail: string) => new HttpError(400, 'bad-request', detail);
const logHeadOf = (state: DeviceLogState) => ({
  seq: state.head.seq,
  hash: bytesToHex(state.head.hash),
});
const versionHeadOf = (account: DevAccount) => ({
  number: account.head.number,
  hash: bytesToHex(account.head.hash),
});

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

function parseVersionOrThrow(bytes: Uint8Array) {
  try {
    return parseVersion(bytes);
  } catch (error) {
    if (error instanceof SyncFormatError) throw bad('version');
    throw error;
  }
}

export function createDevSyncServer(options: DevServerOptions) {
  const versionsKept = Math.max(1, options.versionsKept ?? 10);
  const sessionMs = options.sessionMs ?? 15 * 60 * 1000;
  const challengeMs = options.challengeMs ?? 60 * 1000;
  const canUpload = options.canUpload ?? (() => true);
  const store: DevStore = {
    accounts: new Map(),
    devices: new Map(),
    challenges: new Map(),
    sessions: new Map(),
  };

  const isActive = (account: DevAccount, deviceId: string) =>
    account.logState.devices[deviceId]?.active === true;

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

  function authenticate(request: ApiRequest): { account: DevAccount; deviceId: string } {
    const session = request.token ? store.sessions.get(request.token) : undefined;
    if (!session || session.expiresAt <= options.now()) {
      if (request.token) store.sessions.delete(request.token);
      throw new HttpError(401, 'unauthorized');
    }
    const account = store.accounts.get(session.accountId);
    // A revoked device loses its sessions at once.
    if (!account || !isActive(account, session.deviceId)) {
      store.sessions.delete(request.token as string);
      throw new HttpError(401, 'unauthorized');
    }
    return { account, deviceId: session.deviceId };
  }

  function createAccount(body: Record<string, unknown>): ApiResponse {
    const genesis = decodeBinary(body.genesis, 'genesis');
    const wrapBytes = decodeBinary(body.recoveryWrap, 'recovery wrap');
    const versionBytes = decodeBinary(body.version, 'version');
    const logState = replay([genesis]);
    const id = bytesToHex(logState.accountId);
    const [first] = Object.keys(logState.devices);
    if (store.accounts.has(id)) throw new HttpError(409, 'conflict', 'account exists');
    if (store.devices.has(first)) throw new HttpError(409, 'conflict', 'device exists');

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

    const account: DevAccount = {
      id,
      log: [genesis],
      logState,
      wraps: [{ bytes: wrapBytes, parsed: wrap }],
      confirmations: new Map(),
      versions: new Map([[1, versionBytes]]),
      head: { number: 1, hash: version.hash },
    };
    store.accounts.set(id, account);
    store.devices.set(first, id);
    return ok(
      { accountId: id, logHead: logHeadOf(logState), versionHead: versionHeadOf(account) },
      201,
    );
  }

  function challenge(body: Record<string, unknown>): ApiResponse {
    const deviceId = encodeId(decodeId(body.deviceId, 'device id'));
    const accountId = store.devices.get(deviceId);
    const account = accountId ? store.accounts.get(accountId) : undefined;
    // Same answer for an unknown and a revoked device.
    if (!account || !isActive(account, deviceId)) throw new HttpError(404, 'not-found');
    const value = options.random(CHALLENGE_LENGTH);
    const expiresAt = options.now() + challengeMs;
    store.challenges.set(bytesToHex(value), { deviceId, accountId: account.id, expiresAt });
    return ok({
      accountId: account.id,
      serverId: options.serverId,
      challenge: encodeBinary(value),
      expiresAt,
    });
  }

  function session(body: Record<string, unknown>): ApiResponse {
    const deviceId = encodeId(decodeId(body.deviceId, 'device id'));
    const value = decodeBinary(body.challenge, 'challenge', 64);
    const signature = decodeBinary(body.signature, 'signature', 128);
    const key = bytesToHex(value);
    const pending = store.challenges.get(key);
    store.challenges.delete(key); // single use, success or not
    if (!pending || pending.deviceId !== deviceId || pending.expiresAt <= options.now()) {
      throw new HttpError(401, 'unauthorized');
    }
    const account = store.accounts.get(pending.accountId);
    if (!account || !isActive(account, deviceId)) throw new HttpError(401, 'unauthorized');
    const message = authMessage(
      account.logState.accountId,
      decodeId(deviceId, 'device id'),
      options.serverId,
      value,
    );
    const signPublic = account.logState.devices[deviceId].record.signPublic;
    if (!verifyAuth(signature, message, signPublic)) throw new HttpError(401, 'unauthorized');
    const token = bytesToHex(options.random(32));
    const expiresAt = options.now() + sessionMs;
    store.sessions.set(token, { accountId: account.id, deviceId, expiresAt });
    return ok({ token, expiresAt });
  }

  function getLog(account: DevAccount, query: URLSearchParams): ApiResponse {
    const after = query.has('after') ? Number(query.get('after')) : -1;
    if (!Number.isSafeInteger(after) || after < -1) throw bad('after');
    return ok({ statements: account.log.slice(after + 1).map(encodeBinary) });
  }

  function appendLog(account: DevAccount, deviceId: string, body: Record<string, unknown>) {
    const expected = decodeLogHead(body.expectedHead);
    const head = account.logState.head;
    if (expected.seq !== head.seq || !equalBytes(expected.hash, head.hash)) {
      throw new HttpError(409, 'conflict', 'log moved', { logHead: logHeadOf(account.logState) });
    }
    const statements = decodeStringArray(body.statements, 'statements', 50).map(s =>
      decodeBinary(s, 'statement'),
    );
    if (statements.length === 0) throw bad('no statement');
    const added: string[] = [];
    for (const bytes of statements) {
      const statement = parseStatement(bytes);
      // Recovery-signed statements need the delay of SYNC_PROTOCOLE § 9.3: not in this prototype.
      if (
        statement.signer.kind !== 'device' ||
        bytesToHex(statement.signer.deviceId) !== deviceId
      ) {
        throw new HttpError(403, 'forbidden', 'statement signed by another device');
      }
      if (statement.body.kind === 'add-device') {
        const newId = bytesToHex(statement.body.device.deviceId);
        const owner = store.devices.get(newId);
        if (owner !== undefined && owner !== account.id) {
          throw new HttpError(409, 'conflict', 'device belongs to another account');
        }
        added.push(newId);
      }
    }
    const log = [...account.log, ...statements];
    const logState = replay(log);

    const wraps = decodeStringArray(body.wraps, 'wraps', 100).map(s => {
      const bytes = decodeBinary(s, 'key wrap');
      const parsed = parseWrapOrThrow(bytes);
      checkWrap({ id: account.id, logState }, parsed, deviceId);
      return { bytes, parsed };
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

    account.log = log;
    account.logState = logState;
    account.wraps.push(...wraps);
    confirmations.forEach((value, key) => account.confirmations.set(key, value));
    added.forEach(id => store.devices.set(id, account.id));
    return ok({ logHead: logHeadOf(logState) });
  }

  function putVersion(account: DevAccount, deviceId: string, body: Record<string, unknown>) {
    const bytes = decodeBinary(body.version, 'version');
    const version = parseVersionOrThrow(bytes);
    const { header } = version;
    const state = account.logState;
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
      throw new HttpError(409, 'conflict', 'version moved', {
        versionHead: versionHeadOf(account),
      });
    }
    if (!canUpload(account.id)) throw new HttpError(402, 'payment-required');
    account.versions.set(header.versionNumber, bytes);
    account.head = { number: header.versionNumber, hash: version.hash };
    for (const number of account.versions.keys()) {
      if (number <= account.head.number - versionsKept) account.versions.delete(number);
    }
    return ok({ versionHead: versionHeadOf(account) }, 201);
  }

  function route(request: ApiRequest): ApiResponse {
    const url = new URL(request.path, 'http://dev.invalid');
    const body = isObject(request.body) ? request.body : {};
    const key = `${request.method} ${url.pathname}`;

    if (key === `POST ${ROUTES.createAccount}`) return createAccount(body);
    if (key === `POST ${ROUTES.challenge}`) return challenge(body);
    if (key === `POST ${ROUTES.session}`) return session(body);

    const { account, deviceId } = authenticate(request);
    if (key === `GET ${ROUTES.log}`) return getLog(account, url.searchParams);
    if (key === `POST ${ROUTES.log}`) return appendLog(account, deviceId, body);
    if (key === `GET ${ROUTES.wraps}`) {
      const mine = account.wraps.filter(
        w =>
          w.parsed.header.recipientKind === RecipientKind.Device &&
          bytesToHex(w.parsed.header.recipientId) === deviceId,
      );
      return ok({ wraps: mine.map(w => encodeBinary(w.bytes)) });
    }
    if (key === `GET ${ROUTES.pairing}`) {
      const confirmation = account.confirmations.get(deviceId);
      if (!confirmation) throw new HttpError(404, 'not-found');
      return ok({ confirmation: encodeBinary(confirmation) });
    }
    if (key === `GET ${ROUTES.head}`) return ok({ version: versionHeadOf(account) });
    if (key === `POST ${ROUTES.versions}`) return putVersion(account, deviceId, body);
    if (request.method === 'GET' && url.pathname.startsWith(`${ROUTES.versions}/`)) {
      const number = decodeInteger(Number(url.pathname.slice(ROUTES.versions.length + 1)), 'n', 1);
      const bytes = account.versions.get(number);
      if (!bytes) throw new HttpError(404, 'not-found');
      return ok({ version: encodeBinary(bytes) });
    }
    throw new HttpError(404, 'not-found');
  }

  function handle(request: ApiRequest): ApiResponse {
    try {
      return route(request);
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

  return { handle, store, serverId: options.serverId };
}

export type DevSyncServer = ReturnType<typeof createDevSyncServer>;

/** True when nothing in the store contains `marker` in clear (encrypted data must never leak it). */
export function storeContains(store: DevStore, marker: Uint8Array): boolean {
  const contains = (bytes: Uint8Array) => {
    outer: for (let i = 0; i + marker.length <= bytes.length; i++) {
      for (let j = 0; j < marker.length; j++) if (bytes[i + j] !== marker[j]) continue outer;
      return true;
    }
    return false;
  };
  for (const account of store.accounts.values()) {
    const blobs = [
      ...account.log,
      ...account.wraps.map(w => w.bytes),
      ...account.versions.values(),
      ...account.confirmations.values(),
    ];
    if (blobs.some(contains)) return true;
  }
  return false;
}
