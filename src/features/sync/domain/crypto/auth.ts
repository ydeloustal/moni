/**
 * Device login to the server (docs/SYNC_PROTOCOLE.md § 10, D12): each device signs a fresh challenge with its
 * own key. The server identifier is length-prefixed so that two fields can never be confused.
 */
import { checkLength, concatBytes, u8, utf8 } from './bytes';
import { SyncFormatError } from './errors';
import { ID_LENGTH, label } from './format';
import { sign, verify } from './primitives';

export const CHALLENGE_LENGTH = 32;

export function authMessage(
  accountId: Uint8Array,
  deviceId: Uint8Array,
  serverId: string,
  challenge: Uint8Array,
): Uint8Array {
  const server = utf8(serverId);
  if (server.length === 0 || server.length > 255) throw new SyncFormatError('value', 'server id');
  return concatBytes(
    label('auth'),
    checkLength(accountId, ID_LENGTH, 'account id'),
    checkLength(deviceId, ID_LENGTH, 'device id'),
    u8(server.length),
    server,
    checkLength(challenge, CHALLENGE_LENGTH, 'challenge'),
  );
}

export const signAuth = (
  signSecret: Uint8Array,
  message: Uint8Array,
  entropy: Uint8Array,
): Uint8Array => sign(signSecret, message, entropy);

export const verifyAuth = (
  signature: Uint8Array,
  message: Uint8Array,
  signPublic: Uint8Array,
): boolean => verify(signature, message, signPublic);
