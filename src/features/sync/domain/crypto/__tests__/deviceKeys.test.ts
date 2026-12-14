import {
  createDevice,
  decodePairingOffer,
  DEVICE_RECORD_LENGTH,
  encodeDeviceRecord,
  encodePairingOffer,
} from '../deviceKeys';
import { SyncFormatError } from '../errors';
import { fixedBytes, makeDevice } from './fixtures';

describe('device keys', () => {
  const device = makeDevice(10);

  it('creates distinct signing and key-exchange keys', () => {
    expect(device.record.signPublic).not.toEqual(device.record.kemPublic);
    expect(encodeDeviceRecord(device.record)).toHaveLength(DEVICE_RECORD_LENGTH);
  });

  it('round-trips the pairing offer shown as a QR code (186 bytes)', () => {
    const secret = fixedBytes(32, 7);
    const offer = encodePairingOffer({ record: device.record, secret });
    expect(offer).toHaveLength(186);
    expect(decodePairingOffer(offer)).toEqual({ record: device.record, secret });
  });

  it('refuses a zero device id, reused keys, invalid points and trailing bytes', () => {
    expect(() =>
      createDevice({
        deviceId: new Uint8Array(16),
        signSeed: fixedBytes(48, 1),
        kemSeed: fixedBytes(48, 2),
      }),
    ).toThrow(SyncFormatError);
    expect(() =>
      encodeDeviceRecord({ ...device.record, kemPublic: device.record.signPublic }),
    ).toThrow(SyncFormatError);
    const offer = encodePairingOffer({ record: device.record, secret: fixedBytes(32, 7) });
    const badPoint = offer.slice();
    badPoint[7 + 16 + 64] ^= 1;
    expect(() => decodePairingOffer(badPoint)).toThrow(SyncFormatError);
    const longer = new Uint8Array(offer.length + 1);
    longer.set(offer);
    expect(() => decodePairingOffer(longer)).toThrow(SyncFormatError);
    const zeroSecret = offer.slice();
    zeroSecret.fill(0, offer.length - 32);
    expect(() => decodePairingOffer(zeroSecret)).toThrow(SyncFormatError);
  });
});
