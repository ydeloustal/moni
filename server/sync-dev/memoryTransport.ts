/**
 * Transport that hands requests straight to the handler, with a JSON round trip so that tests see exactly
 * what would travel over HTTP. Used by tests; the demo uses the HTTP transport.
 */
import type { ApiResponse } from '@/features/sync/domain/api';
import type { SyncTransport } from '@/features/sync/services/transport';
import type { DevSyncServer } from './handler';

const roundTrip = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

export const memoryTransport =
  (server: DevSyncServer): SyncTransport =>
  async request => {
    const response: ApiResponse = await server.handle(roundTrip(request));
    return roundTrip(response);
  };
