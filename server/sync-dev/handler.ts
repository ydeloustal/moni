/**
 * LOCAL DEVELOPMENT sync server (docs/SYNC_PROTOTYPE.md): the shared rules of server/sync-core over an
 * in-memory repository. Never deployed, fictitious data only: the format 1 protocol is a draft until its
 * cryptographic review.
 */
import type { ApiRequest, ApiResponse } from '@/features/sync/domain/api';
import { createSyncHandler, type RequestContext } from '../sync-core/handler';
import { memoryRepository, storeContains } from '../sync-core/memoryRepository';

export { storeContains };

export interface DevServerOptions {
  serverId: string;
  random: (length: number) => Uint8Array;
  /** Milliseconds. */
  now: () => number;
  versionsKept?: number;
  sessionMs?: number;
  challengeMs?: number;
  canUpload?: (accountId: string) => boolean;
  /** Like production: every request must carry a user (tests pass it in the context). */
  requireUser?: boolean;
}

export function createDevSyncServer(options: DevServerOptions) {
  const repository = memoryRepository();
  const handler = createSyncHandler({ ...options, repository });
  return {
    handle: (request: ApiRequest, context?: RequestContext): Promise<ApiResponse> =>
      handler.handle(request, context),
    store: repository.store,
    serverId: options.serverId,
  };
}

export type DevSyncServer = ReturnType<typeof createDevSyncServer>;
