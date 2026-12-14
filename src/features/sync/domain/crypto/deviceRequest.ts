/**
 * Device request relayed by the server (docs/SYNC_PROTOCOLE.md § 16): a new device asks to join, a device
 * already in the account approves it after the user compared a 6-digit code shown on both screens.
 *
 * The code is a short authentication string over everything that matters (the new device's record, the
 * account, the approving device) and over two random nonces, with commit-then-reveal so that nobody,
 * the server included, can choose its values after seeing the other side's:
 *   1. the new device N sends its record and SHA-256 of its nonce nN (commitment);
 *   2. the approving device A answers with its nonce nA (it remembers it, and the record it saw);
 *   3. N reveals nN only after it received nA; A checks nN against the commitment.
 * A server that swaps the record, or sends N to an account it controls, has one chance in a million that
 * the two codes match. Its only other option is to block the request.
 */
import { checkLength, concatBytes } from './bytes';
import { encodeDeviceRecord, type DeviceRecord } from './deviceKeys';
import { HASH_LENGTH, ID_LENGTH, label } from './format';
import { sha256 } from './primitives';

export const REQUEST_NONCE_LENGTH = 32;

export const deviceRequestCommitment = (nonce: Uint8Array): Uint8Array =>
  sha256(
    concatBytes(
      label('device-request-commit'),
      checkLength(nonce, REQUEST_NONCE_LENGTH, 'request nonce'),
    ),
  );

export interface DeviceRequestCodeInput {
  record: DeviceRecord;
  accountId: Uint8Array;
  approverDeviceId: Uint8Array;
  requesterNonce: Uint8Array;
  approverNonce: Uint8Array;
}

/** Six digits (the first 32 bits of a SHA-256, modulo 10^6: the bias, below 2^-12, does not matter). */
export function deviceRequestCode(input: DeviceRequestCodeInput): string {
  const digest = sha256(
    concatBytes(
      label('device-request-code'),
      encodeDeviceRecord(input.record),
      checkLength(input.accountId, ID_LENGTH, 'account id'),
      checkLength(input.approverDeviceId, ID_LENGTH, 'approver id'),
      checkLength(input.requesterNonce, REQUEST_NONCE_LENGTH, 'requester nonce'),
      checkLength(input.approverNonce, REQUEST_NONCE_LENGTH, 'approver nonce'),
    ),
  );
  const value = ((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0;
  return String(value % 1_000_000).padStart(6, '0');
}

export const DEVICE_REQUEST_COMMITMENT_LENGTH = HASH_LENGTH;
