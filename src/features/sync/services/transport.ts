/**
 * The only door between the sync client and a server: one request in, one response out. The app provides
 * NO implementation yet (Moni stays offline, AGENTS.md); the local prototype uses an in-memory or a
 * development HTTP transport (server/sync-dev).
 */
import type { ApiRequest, ApiResponse } from '../domain/api';

export type SyncTransport = (request: ApiRequest) => Promise<ApiResponse>;
