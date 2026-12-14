/**
 * Typed calls of API v0 over any transport. Response bodies are untrusted: their shape is checked here, their
 * content is checked cryptographically by the sync client.
 */
import {
  decodeLogHead,
  decodeStringArray,
  decodeVersionHead,
  isObject,
  ROUTES,
  WireFormatError,
  type ApiErrorCode,
  type ApiRequest,
  type AppendLogBody,
  type CreateAccountBody,
  type RecoveryBody,
  type SessionBody,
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
    async putVersion(token: string, version: string) {
      const r = await call({ method: 'POST', path: ROUTES.versions, token, body: { version } });
      return decodeVersionHead(r.versionHead);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
