/**
 * Sorts sync failures into what the automatic sync does next. PURE. Errors are recognised by their name and
 * fields (not `instanceof`), so this module pulls no crypto or network code.
 *
 * - `transient`: network down, server unavailable, another device writing at the same moment → retried
 *   later, with a growing wait; local changes stay on the device meanwhile.
 * - `not-linked`: this device is no longer linked (forgotten during the sync) → nothing to do.
 * - `fatal`: retrying cannot help (revoked, signed out, invalid data…) → no loop; `blocking` errors wait
 *   for an explicit request, the others for the next user action (app reopened, change).
 */
import type { SyncErrorKind } from './syncState';

export type SyncFailure =
  | { kind: 'transient' }
  | { kind: 'not-linked' }
  | { kind: 'fatal'; error: SyncErrorKind; blocking: boolean };

const TRANSIENT: SyncFailure = { kind: 'transient' };
const fatal = (error: SyncErrorKind, blocking: boolean): SyncFailure => ({
  kind: 'fatal',
  error,
  blocking,
});

/** Messages of a failed `fetch` (React Native, Chrome, Safari, Firefox) or of an offline auth call. */
const NETWORK_MESSAGE =
  /network|failed to fetch|load failed|fetch failed|internet|offline|timed? ?out/i;

const NETWORK_NAMES = new Set(['AbortError', 'TimeoutError', 'AuthRetryableFetchError']);

/** Codes of SyncClientError (src/features/sync/services/syncClient.ts). */
const CLIENT_CODES: Record<string, SyncFailure> = {
  busy: TRANSIENT,
  'not-linked': { kind: 'not-linked' },
  revoked: fatal('revoked', true),
  rollback: fatal('invalid-data', true),
  'account-mismatch': fatal('invalid-data', true),
  'server-mismatch': fatal('invalid-data', true),
  'missing-key': fatal('invalid-data', true),
  'invalid-data': fatal('invalid-data', true),
};

function fromStatus(status: number): SyncFailure {
  if (status === 0 || status === 408 || status === 409 || status === 425 || status === 429) {
    return TRANSIENT;
  }
  if (status >= 500) return TRANSIENT;
  if (status === 401) return fatal('signed-out', false);
  if (status === 404) return fatal('revoked', true);
  if (status === 402 || status === 403 || status === 413) return fatal('refused', false);
  return fatal('unknown', false);
}

export function classifySyncError(error: unknown): SyncFailure {
  if (!(error instanceof Error)) return fatal('unknown', false);
  const fields = error as Error & { code?: unknown; status?: unknown };
  switch (error.name) {
    case 'SyncClientError':
      return (
        (typeof fields.code === 'string' && CLIENT_CODES[fields.code]) || fatal('unknown', false)
      );
    case 'SyncApiError':
      return typeof fields.status === 'number'
        ? fromStatus(fields.status)
        : fatal('unknown', false);
    case 'SchemaMismatchError':
      return fatal('update-required', true);
    case 'SyncFormatError':
      // An unknown format version or suite: written by a newer Moni.
      return fields.code === 'version' || fields.code === 'suite'
        ? fatal('update-required', true)
        : fatal('invalid-data', true);
    case 'SyncCryptoError':
    case 'DeviceLogError':
      return fatal('invalid-data', true);
    case 'WireFormatError':
      // An answer that is not the server's (captive portal of a public Wi-Fi, proxy): like no network.
      return TRANSIENT;
  }
  if (NETWORK_NAMES.has(error.name)) return TRANSIENT;
  if (typeof fields.status === 'number' && fields.status === 0) return TRANSIENT;
  if (NETWORK_MESSAGE.test(error.message)) return TRANSIENT;
  return fatal('unknown', false);
}
