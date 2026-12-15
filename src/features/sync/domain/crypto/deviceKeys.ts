/**
 * Device keys (docs/SYNC_PROTOCOLE.md § 3 and § 7.1): each device has its own identifier, its own signing key
 * (connection to the server, statements, versions) and its own key-exchange key (receives the data keys).
 * Two distinct key pairs: a key is never used for two purposes.
 */
import { ByteReader, checkLength, concatBytes, equalBytes, isZero, u8 } from './bytes';
import { SyncFormatError } from './errors';
import {
  FORMAT_VERSION,
  ID_LENGTH,
  ObjectType,
  prefix,
  PUBLIC_KEY_LENGTH,
  readPrefix,
  SECRET_SEED_LENGTH,
} from './format';
import { isValidPublicKey, publicKeyOf, secretKeyFromSeed } from './primitives';

export interface DeviceRecord {
  deviceId: Uint8Array;
  signPublic: Uint8Array;
  kemPublic: Uint8Array;
  /** Highest format version this device can read. */
  maxFormat: number;
}

export interface DeviceSecrets {
  deviceId: Uint8Array;
  signSecret: Uint8Array;
  kemSecret: Uint8Array;
}

export const DEVICE_RECORD_LENGTH = ID_LENGTH + 2 * PUBLIC_KEY_LENGTH + 1;

/** Random bytes supplied by the caller (system generator): 16 + 48 + 48 bytes. */
export interface DeviceRandomness {
  deviceId: Uint8Array;
  signSeed: Uint8Array;
  kemSeed: Uint8Array;
}

export function createDevice(random: DeviceRandomness): {
  secrets: DeviceSecrets;
  record: DeviceRecord;
} {
  const deviceId = checkLength(random.deviceId, ID_LENGTH, 'device id');
  if (isZero(deviceId)) throw new SyncFormatError('value', 'device id must not be zero');
  const signSecret = secretKeyFromSeed(
    checkLength(random.signSeed, SECRET_SEED_LENGTH, 'sign seed'),
  );
  const kemSecret = secretKeyFromSeed(checkLength(random.kemSeed, SECRET_SEED_LENGTH, 'kem seed'));
  return {
    secrets: { deviceId, signSecret, kemSecret },
    record: {
      deviceId,
      signPublic: publicKeyOf(signSecret),
      kemPublic: publicKeyOf(kemSecret),
      maxFormat: FORMAT_VERSION,
    },
  };
}

export function validateDeviceRecord(record: DeviceRecord): DeviceRecord {
  checkLength(record.deviceId, ID_LENGTH, 'device id');
  if (isZero(record.deviceId)) throw new SyncFormatError('value', 'device id must not be zero');
  if (!isValidPublicKey(record.signPublic) || !isValidPublicKey(record.kemPublic)) {
    throw new SyncFormatError('value', 'invalid device public key');
  }
  if (equalBytes(record.signPublic, record.kemPublic)) {
    throw new SyncFormatError('value', 'signing and key-exchange keys must differ');
  }
  if (
    !Number.isInteger(record.maxFormat) ||
    record.maxFormat < FORMAT_VERSION ||
    record.maxFormat > 0xff
  ) {
    throw new SyncFormatError('value', 'invalid max format');
  }
  return record;
}

export const encodeDeviceRecord = (record: DeviceRecord): Uint8Array => {
  validateDeviceRecord(record);
  return concatBytes(record.deviceId, record.signPublic, record.kemPublic, u8(record.maxFormat));
};

export const readDeviceRecord = (reader: ByteReader): DeviceRecord =>
  validateDeviceRecord({
    deviceId: reader.bytes(ID_LENGTH),
    signPublic: reader.bytes(PUBLIC_KEY_LENGTH),
    kemPublic: reader.bytes(PUBLIC_KEY_LENGTH),
    maxFormat: reader.u8(),
  });

/** A device record on its own (147 bytes), as a device request carries it. */
export function decodeDeviceRecord(bytes: Uint8Array): DeviceRecord {
  const reader = new ByteReader(bytes);
  const record = readDeviceRecord(reader);
  reader.end();
  return record;
}

/** Random secret of a pairing offer: it only travels from one screen to the other (QR code). */
export const PAIRING_SECRET_LENGTH = 32;

export interface PairingOffer {
  record: DeviceRecord;
  /**
   * Lets the new device check that the account it joins is the one of the device that scanned the QR code,
   * and not an account made up by the server (pairing.ts).
   */
  secret: Uint8Array;
}

/** Shown as a QR code by the new device and scanned by a device already in the account (§ 9.2). */
export const encodePairingOffer = (offer: PairingOffer): Uint8Array =>
  concatBytes(
    prefix(ObjectType.PairingOffer),
    encodeDeviceRecord(offer.record),
    checkLength(offer.secret, PAIRING_SECRET_LENGTH, 'pairing secret'),
  );

export function decodePairingOffer(bytes: Uint8Array): PairingOffer {
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.PairingOffer);
  const record = readDeviceRecord(reader);
  const secret = reader.bytes(PAIRING_SECRET_LENGTH);
  reader.end();
  if (isZero(secret)) throw new SyncFormatError('value', 'pairing secret must not be zero');
  return { record, secret };
}
