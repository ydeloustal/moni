/**
 * Typed calls of API v0 over any transport. Response bodies are untrusted: their shape is checked here, their
 * content is checked cryptographically by the sync client.
 */
import {
  decodeBinary,
  decodeId,
  decodeInteger,
  decodeLogHead,
  decodeStringArray,
  decodeVersionHead,
  encodeId,
  isObject,
  ROUTES,
  WireFormatError,
  type ApiErrorCode,
  type ApiRequest,
  type AppendLogBody,
  type CreateAccountBody,
  type DeviceRequestBody,
  type DeviceRequestStatus,
  type RecoveryBody,
  type RecoveryShareBody,
  type LogHead,
  type SessionBody,
  deviceRequestPath,
} from '../domain/api';
import type { SyncTransport } from './transport';

export class SyncApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | 'unknown';
  readonly body: Record<string, unknown>;

  constructor(status: number, body: unknown) {
    const fields = isObject(body) ? body : {};
    const code = typeof fields.error === 'string' ? (fields.error as ApiErrorCode) : 'unknown';
    super(`Sync server answered ${status} (${code})`);
    this.name = 'SyncApiError';
    this.status = status;
    this.code = code;
    this.body = fields;
  }
}

function str(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new WireFormatError(what);
  return value;
}

const nullableStr = (value: unknown, what: string): string | null =>
  value === null || value === undefined ? null : str(value, what);

export interface DeviceRequestInfo {
  id: string;
  accountId: Uint8Array;
  record: Uint8Array;
  commitment: Uint8Array;
  status: DeviceRequestStatus;
  approver: { deviceId: Uint8Array; nonce: Uint8Array } | null;
  requesterNonce: Uint8Array | null;
  createdAt: number;
  expiresAt: number;
}

function deviceRequestOf(value: unknown): DeviceRequestInfo {
  if (!isObject(value)) throw new WireFormatError('device request');
  const status = value.status;
  if (
    status !== 'pending' &&
    status !== 'approving' &&
    status !== 'approved' &&
    status !== 'declined'
  ) {
    throw new WireFormatError('device request status');
  }
  const approver = value.approver;
  if (approver !== null && !isObject(approver)) throw new WireFormatError('approver');
  return {
    id: encodeId(decodeId(value.id, 'request id')),
    accountId: decodeId(value.accountId, 'account id'),
    record: decodeBinary(value.record, 'device record', 512),
    commitment: decodeBinary(value.commitment, 'commitment', 64),
    status,
    approver: approver
      ? {
          deviceId: decodeId(approver.deviceId, 'approver id'),
          nonce: decodeBinary(approver.nonce, 'approver nonce', 64),
        }
      : null,
    requesterNonce:
      value.requesterNonce === null ? null : decodeBinary(value.requesterNonce, 'nonce', 64),
    createdAt: decodeInteger(value.createdAt, 'created at'),
    expiresAt: decodeInteger(value.expiresAt, 'expires at'),
  };
}

export function createApiClient(transport: SyncTransport) {
  async function call(request: ApiRequest): Promise<Record<string, unknown>> {
    const response = await transport(request);
    if (response.status < 200 || response.status >= 300) {
      throw new SyncApiError(response.status, response.body);
    }
    if (!isObject(response.body)) throw new WireFormatError('response');
    return response.body;
  }

  return {
    async createAccount(body: CreateAccountBody) {
      const r = await call({ method: 'POST', path: ROUTES.createAccount, body });
      return {
        accountId: str(r.accountId, 'account id'),
        logHead: decodeLogHead(r.logHead),
        versionHead: decodeVersionHead(r.versionHead),
      };
    },
    /** The signed-in user's own account (production server only). */
    async accountStatus() {
      const r = await call({ method: 'GET', path: ROUTES.accountStatus });
      if (r.accountId === null) return null;
      return {
        accountId: str(r.accountId, 'account id'),
        logHead: decodeLogHead(r.logHead),
        statements: decodeStringArray(r.statements, 'statements', 100_000),
        recoverySeal: nullableStr(r.recoverySeal, 'recovery seal'),
      };
    },
    async recover(body: RecoveryBody) {
      const r = await call({ method: 'POST', path: ROUTES.recovery, body });
      return {
        accountId: str(r.accountId, 'account id'),
        logHead: decodeLogHead(r.logHead),
        recoveryWraps: decodeStringArray(r.recoveryWraps, 'recovery wraps', 10_000),
      };
    },
    async challenge(deviceId: string) {
      const r = await call({ method: 'POST', path: ROUTES.challenge, body: { deviceId } });
      return {
        accountId: str(r.accountId, 'account id'),
        serverId: str(r.serverId, 'server id'),
        challenge: str(r.challenge, 'challenge'),
      };
    },
    async session(body: SessionBody) {
      const r = await call({ method: 'POST', path: ROUTES.session, body });
      return { token: str(r.token, 'token'), expiresAt: Number(r.expiresAt) };
    },
    async log(token: string, after: number) {
      const r = await call({ method: 'GET', path: `${ROUTES.log}?after=${after}`, token });
      return decodeStringArray(r.statements, 'statements', 100_000);
    },
    async appendLog(token: string, body: AppendLogBody) {
      const r = await call({ method: 'POST', path: ROUTES.log, token, body });
      return decodeLogHead(r.logHead);
    },
    async wraps(token: string) {
      const r = await call({ method: 'GET', path: ROUTES.wraps, token });
      return decodeStringArray(r.wraps, 'wraps', 100_000);
    },
    async pairing(token: string) {
      const r = await call({ method: 'GET', path: ROUTES.pairing, token });
      return str(r.confirmation, 'confirmation');
    },
    async head(token: string) {
      const r = await call({ method: 'GET', path: ROUTES.head, token });
      return decodeVersionHead(r.version);
    },
    async version(token: string, number: number) {
      const r = await call({ method: 'GET', path: `${ROUTES.versions}/${number}`, token });
      return str(r.version, 'version');
    },
    async putRecoverySeal(token: string, seal: string | null, expectedHead: LogHead) {
      await call({
        method: 'POST',
        path: ROUTES.recoverySeal,
        token,
        body: { seal, expectedHead },
      });
    },
    /**
     * The account's shared recovery key (§ 17) and password seal (§ 15). `seal` is undefined when the server
     * predates 15/12/2026 (route unknown): whether a seal exists is then not known.
     */
    async recoveryLocks(
      token: string,
    ): Promise<{ share: string | null; seal: string | null | undefined }> {
      try {
        const r = await call({ method: 'GET', path: ROUTES.recoveryShare, token });
        return {
          share: nullableStr(r.share, 'recovery share'),
          // Withheld from this session (Google, TOTP not given): whether a seal exists is not known.
          seal: r.sealWithheld === true ? undefined : nullableStr(r.seal, 'recovery seal'),
        };
      } catch (error) {
        if (error instanceof SyncApiError && error.status === 404) {
          return { share: null, seal: undefined };
        }
        throw error;
      }
    },
    async putRecoveryShare(token: string, body: RecoveryShareBody) {
      await call({ method: 'POST', path: ROUTES.recoveryShare, token, body });
    },
    /** New device (signed-in user, no device session). */
    async createDeviceRequest(body: DeviceRequestBody) {
      return deviceRequestOf(await call({ method: 'POST', path: ROUTES.deviceRequests, body }));
    },
    async deviceRequest(id: string) {
      return deviceRequestOf(await call({ method: 'GET', path: deviceRequestPath(id) }));
    },
    async revealDeviceRequest(id: string, nonce: string) {
      return deviceRequestOf(
        await call({ method: 'POST', path: deviceRequestPath(id, 'reveal'), body: { nonce } }),
      );
    },
    /** Device already in the account (device session). */
    async cancelDeviceRequest(id: string) {
      await call({ method: 'POST', path: deviceRequestPath(id, 'cancel'), body: {} });
    },
    async deviceRequests(token: string) {
      const r = await call({ method: 'GET', path: ROUTES.deviceRequests, token });
      if (!Array.isArray(r.requests) || r.requests.length > 100) {
        throw new WireFormatError('device requests');
      }
      return r.requests.map(deviceRequestOf);
    },
    async answerDeviceRequest(token: string, id: string, nonce: string) {
      return deviceRequestOf(
        await call({
          method: 'POST',
          path: deviceRequestPath(id, 'answer'),
          token,
          body: { nonce },
        }),
      );
    },
    async declineDeviceRequest(token: string, id: string) {
      await call({ method: 'POST', path: deviceRequestPath(id, 'decline'), token, body: {} });
    },
    async putVersion(token: string, version: string) {
      const r = await call({ method: 'POST', path: ROUTES.versions, token, body: { version } });
      return decodeVersionHead(r.versionHead);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
