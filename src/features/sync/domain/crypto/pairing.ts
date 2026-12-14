/**
 * Pairing confirmation (docs/SYNC_PROTOCOLE.md § 9.2, added for the local prototype on 10/12/2026).
 *
 * Problem: the new device N learns its account from the server. A dishonest server could create an account of
 * its own, add N's public record to it and send N there; N would then encrypt its data with a key the server
 * chose. Fix: N's QR code also carries a random secret that never reaches the server. The device that scans
 * the code proves, with that secret, which account and which ADD_DEVICE statement it wrote.
 */
import { checkLength, concatBytes, EMPTY, equalBytes } from './bytes';
import { PAIRING_SECRET_LENGTH } from './deviceKeys';
import { HASH_LENGTH, ID_LENGTH, label } from './format';
import { hkdf, hmacSha256 } from './primitives';

export const PAIRING_CONFIRMATION_LENGTH = 32;

/** MAC of (account id, hash of the ADD_DEVICE statement) under a key derived from the pairing secret. */
export function pairingConfirmation(
  secret: Uint8Array,
  accountId: Uint8Array,
  addDeviceHash: Uint8Array,
): Uint8Array {
  const key = hkdf(
    checkLength(secret, PAIRING_SECRET_LENGTH, 'pairing secret'),
    EMPTY,
    label('pairing-key'),
    32,
  );
  return hmacSha256(
    key,
    concatBytes(
      label('pairing-confirm'),
      checkLength(accountId, ID_LENGTH, 'account id'),
      checkLength(addDeviceHash, HASH_LENGTH, 'statement hash'),
    ),
  );
}

export const checkPairingConfirmation = (
  confirmation: Uint8Array,
  secret: Uint8Array,
  accountId: Uint8Array,
  addDeviceHash: Uint8Array,
): boolean =>
  confirmation.length === PAIRING_CONFIRMATION_LENGTH &&
  equalBytes(confirmation, pairingConfirmation(secret, accountId, addDeviceHash));
