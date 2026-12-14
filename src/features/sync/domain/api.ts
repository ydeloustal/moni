/**
 * Contract between the sync client and the sync server: API "v0" of the LOCAL PROTOTYPE
 * (docs/SYNC_PROTOTYPE.md). Pure: types, routes and wire encoding only, no network.
 *
 * Binary objects (statements, key wraps, versions, challenges, signatures) travel as standard base64; account
 * and device ids as lowercase hex. Everything the client receives is checked again cryptographically:
 * the server is not trusted.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { fromBase64, toBase64 } from '@/utils/base64';

export const API_PREFIX = '/v0';

export type HttpMethod = 'GET' | 'POST';

/** What a transport carries: one request, one response. Bodies are JSON values. */
export interface ApiRequest {
  method: HttpMethod;
  /** Path and query string, e.g. "/v0/log?after=3". */
  path: string;
  /** Session token, sent as "Authorization: Bearer …" over HTTP. */
  token?: string;
  body?: unknown;
}

export interface ApiResponse {
  status: number;
  body: unknown;
}

export type ApiErrorCode =
  | 'bad-request'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'too-large'
  | 'payment-required';

export interface ApiErrorBody {
  error: ApiErrorCode;
  detail?: string;
}

export interface LogHead {
  seq: number;
  /** Hex hash of the last statement. */
  hash: string;
}

export interface VersionHead {
  number: number;
  /** Hex hash of the version (signature excluded). */
  hash: string;
}

/* ---------- requests and results ---------- */

export interface CreateAccountBody {
  /** GENESIS statement signed by the first device. */
  genesis: string;
  /** DK_1 wrapped for the recovery key, signed by the first device. */
  recoveryWrap: string;
  /** Version 1, encrypted with DK_1. */
  version: string;
}
export interface CreateAccountResult {
  accountId: string;
  logHead: LogHead;
  versionHead: VersionHead;
}

export interface ChallengeBody {
  deviceId: string;
}
export interface ChallengeResult {
  /** Account the server says this device belongs to: checked by the device (pairing confirmation). */
  accountId: string;
  serverId: string;
  challenge: string;
  expiresAt: number;
}

export interface SessionBody {
  deviceId: string;
  challenge: string;
  signature: string;
}
export interface SessionResult {
  token: string;
  expiresAt: number;
}

export interface LogResult {
  /** Statements after the requested position, in order. */
  statements: string[];
}

export interface PairingConfirmationBody {
  deviceId: string;
  confirmation: string;
}
export interface AppendLogBody {
  statements: string[];
  /** Data keys wrapped for the devices these statements add (or for everyone, after a rotation). */
  wraps: string[];
  pairing: PairingConfirmationBody[];
  /** Head the device built on: the server refuses the append if the log moved meanwhile. */
  expectedHead: LogHead;
}
export interface AppendLogResult {
  logHead: LogHead;
}

export interface WrapsResult {
  /** Key wraps addressed to the authenticated device, every epoch. */
  wraps: string[];
}

export interface PairingResult {
  confirmation: string;
}

export interface HeadResult {
  version: VersionHead;
}

export interface VersionResult {
  version: string;
}

export interface PutVersionBody {
  version: string;
}
export interface PutVersionResult {
  versionHead: VersionHead;
}

/** New device through the recovery code (signed-in user only, on their own account). */
export interface RecoveryBody {
  /** RECOVERY_ADD_DEVICE of the new device, then any REVOKE_DEVICE, all signed with the recovery key. */
  statements: string[];
  expectedHead: LogHead;
}
export interface RecoveryResult {
  accountId: string;
  logHead: LogHead;
  /** Data keys wrapped for the recovery key, every epoch: only the recovery code opens them. */
  recoveryWraps: string[];
}

/** Where a signed-in user stands: no account yet, or the account's log head (to recover a device). */
export interface AccountStatusResult {
  accountId: string | null;
  logHead: LogHead | null;
  /** The whole device log (public keys and signatures only), checked again by the device. */
  statements: string[];
}

/* ---------- routes ---------- */

export const ROUTES = {
  createAccount: `${API_PREFIX}/accounts`,
  accountStatus: `${API_PREFIX}/accounts/mine`,
  recovery: `${API_PREFIX}/recovery`,
  challenge: `${API_PREFIX}/auth/challenge`,
  session: `${API_PREFIX}/auth/session`,
  log: `${API_PREFIX}/log`,
  wraps: `${API_PREFIX}/wraps`,
  pairing: `${API_PREFIX}/pairing`,
  head: `${API_PREFIX}/versions/head`,
  versions: `${API_PREFIX}/versions`,
} as const;

/* ---------- wire encoding ---------- */

export class WireFormatError extends Error {
  constructor(what: string) {
    super(`Invalid ${what}`);
    this.name = 'WireFormatError';
  }
}

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const HEX = /^(?:[0-9a-f]{2})+$/;

export const encodeBinary = (bytes: Uint8Array): string => toBase64(bytes);

/** Strict base64 (the app's decoder skips unknown characters, which is not acceptable on the wire). */
export function decodeBinary(
  value: unknown,
  what: string,
  maxLength = 24 * 1024 * 1024,
): Uint8Array {
  if (typeof value !== 'string' || value.length > maxLength || !BASE64.test(value)) {
    throw new WireFormatError(what);
  }
  return fromBase64(value);
}

export const encodeId = (bytes: Uint8Array): string => bytesToHex(bytes);

export function decodeId(value: unknown, what: string, length = 16): Uint8Array {
  if (typeof value !== 'string' || value.length !== length * 2 || !HEX.test(value)) {
    throw new WireFormatError(what);
  }
  return hexToBytes(value);
}

export function decodeStringArray(value: unknown, what: string, max = 1000): string[] {
  if (!Array.isArray(value) || value.length > max || !value.every(v => typeof v === 'string')) {
    throw new WireFormatError(what);
  }
  return value;
}

export function decodeInteger(value: unknown, what: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    throw new WireFormatError(what);
  }
  return value;
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function decodeLogHead(value: unknown): { seq: number; hash: Uint8Array } {
  if (!isObject(value)) throw new WireFormatError('log head');
  return { seq: decodeInteger(value.seq, 'log head'), hash: decodeId(value.hash, 'log head', 32) };
}

export function decodeVersionHead(value: unknown): { number: number; hash: Uint8Array } {
  if (!isObject(value)) throw new WireFormatError('version head');
  return {
    number: decodeInteger(value.number, 'version head', 1),
    hash: decodeId(value.hash, 'version head', 32),
  };
}
