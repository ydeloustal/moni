/**
 * Errors of the sync crypto domain.
 *
 * - SyncFormatError: the bytes do not follow the format (truncated, unknown version, invalid value). Precise codes
 *   help debugging and reveal nothing secret: the structure is public.
 * - SyncCryptoError: a signature or a decryption failed. One message whatever the cause, so that an error never
 *   tells an attacker which check failed.
 */
export type SyncFormatErrorCode =
  'truncated' | 'trailing' | 'magic' | 'version' | 'suite' | 'type' | 'size' | 'value';

export class SyncFormatError extends Error {
  readonly code: SyncFormatErrorCode;

  constructor(code: SyncFormatErrorCode, detail?: string) {
    super(detail ? `Invalid sync data (${code}): ${detail}` : `Invalid sync data (${code})`);
    this.name = 'SyncFormatError';
    this.code = code;
  }
}

export class SyncCryptoError extends Error {
  constructor() {
    super('Authentication failed');
    this.name = 'SyncCryptoError';
  }
}
