/**
 * RFC 9180, appendix A.3.1: DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-128-GCM, base mode.
 * Same KEM and KDF as Moni; only the AEAD key length differs from the AES-256-GCM suite used in production.
 */
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { SyncCryptoError } from '../errors';
import {
  AES_128_GCM,
  AES_256_GCM,
  deriveKeyPair,
  encapsulate,
  keySchedule,
  openBase,
  sealBase,
} from '../hpke';

const h = hexToBytes;
const RFC = {
  info: '4f6465206f6e2061204772656369616e2055726e',
  ikmE: '4270e54ffd08d79d5928020af4686d8f6b7d35dbe470265f1f5aa22816ce860e',
  pkEm: '04a92719c6195d5085104f469a8b9814d5838ff72b60501e2c4466e5e67b325ac98536d7b61a1af4b78e5b7f951c0900be863c403ce65c9bfcb9382657222d18c4',
  skEm: '4995788ef4b9d6132b249ce59a77281493eb39af373d236a1fe415cb0c2d7beb',
  ikmR: '668b37171f1072f3cf12ea8a236a45df23fc13b82af3609ad1e354f6ef817550',
  pkRm: '04fe8c19ce0905191ebc298a9245792531f26f0cece2460639e8bc39cb7f706a826a779b4cf969b8a0e539c7f62fb3d30ad6aa8f80e30f1d128aafd68a2ce72ea0',
  skRm: 'f3ce7fdae57e1a310d87f1ebbde6f328be0a99cdbcadf4d6589cf29de4b8ffd2',
  sharedSecret: 'c0d26aeab536609a572b07695d933b589dcf363ff9d93c93adea537aeabb8cb8',
  keyScheduleContext:
    '00b88d4e6d91759e65e87c470e8b9141113e9ad5f0c8ceefc1e088c82e6980500798e486f9c9c09c9b5c753ac72d6005de254c607d1b534ed11d493ae1c1d9ac85',
  secret: '2eb7b6bf138f6b5aff857414a058a3f1750054a9ba1f72c2cf0684a6f20b10e1',
  key: '868c066ef58aae6dc589b6cfdd18f97e',
  baseNonce: '4e0bc5018beba4bf004cca59',
  exporterSecret: '14ad94af484a7ad3ef40e9f3be99ecc6fa9036df9d4920548424df127ee0d99f',
  pt: '4265617574792069732074727574682c20747275746820626561757479',
  aad0: '436f756e742d30',
  ct0: '5ad590bb8baa577f8619db35a36311226a896e7342a6d836d8b7bcd2f20b6c7f9076ac232e3ab2523f39513434',
};

describe('HPKE — RFC 9180 A.3.1 vectors', () => {
  it('derives the RFC key pairs', () => {
    const e = deriveKeyPair(h(RFC.ikmE));
    const r = deriveKeyPair(h(RFC.ikmR));
    expect(bytesToHex(e.secretKey)).toBe(RFC.skEm);
    expect(bytesToHex(e.publicKey)).toBe(RFC.pkEm);
    expect(bytesToHex(r.secretKey)).toBe(RFC.skRm);
    expect(bytesToHex(r.publicKey)).toBe(RFC.pkRm);
  });

  it('computes the RFC shared secret and key schedule', () => {
    const { enc, sharedSecret } = encapsulate(h(RFC.pkRm), h(RFC.ikmE));
    expect(bytesToHex(enc)).toBe(RFC.pkEm);
    expect(bytesToHex(sharedSecret)).toBe(RFC.sharedSecret);
    const schedule = keySchedule(AES_128_GCM, sharedSecret, h(RFC.info));
    expect(bytesToHex(schedule.context)).toBe(RFC.keyScheduleContext);
    expect(bytesToHex(schedule.secret)).toBe(RFC.secret);
    expect(bytesToHex(schedule.key)).toBe(RFC.key);
    expect(bytesToHex(schedule.baseNonce)).toBe(RFC.baseNonce);
    expect(bytesToHex(schedule.exporterSecret)).toBe(RFC.exporterSecret);
  });

  it('seals and opens the RFC message of sequence 0', () => {
    const sealed = sealBase(
      AES_128_GCM,
      h(RFC.pkRm),
      h(RFC.info),
      h(RFC.aad0),
      h(RFC.pt),
      h(RFC.ikmE),
    );
    expect(bytesToHex(sealed.ciphertext)).toBe(RFC.ct0);
    const opened = openBase(
      AES_128_GCM,
      sealed.enc,
      h(RFC.skRm),
      h(RFC.info),
      h(RFC.aad0),
      sealed.ciphertext,
    );
    expect(bytesToHex(opened)).toBe(RFC.pt);
  });
});

describe('HPKE — AES-256-GCM suite used by Moni', () => {
  const recipient = deriveKeyPair(new Uint8Array(32).fill(7));
  const info = new TextEncoder().encode('context');
  const message = new TextEncoder().encode('data key');
  const sealed = sealBase(
    AES_256_GCM,
    recipient.publicKey,
    info,
    new Uint8Array(0),
    message,
    new Uint8Array(32).fill(9),
  );

  it('round-trips', () => {
    expect(
      openBase(
        AES_256_GCM,
        sealed.enc,
        recipient.secretKey,
        info,
        new Uint8Array(0),
        sealed.ciphertext,
      ),
    ).toEqual(message);
  });

  it('fails with another info, another recipient, a modified ciphertext or a modified enc', () => {
    const other = deriveKeyPair(new Uint8Array(32).fill(8));
    const flipped = sealed.ciphertext.slice();
    flipped[0] ^= 1;
    const badEnc = sealed.enc.slice();
    badEnc[10] ^= 1;
    const empty = new Uint8Array(0);
    expect(() =>
      openBase(AES_256_GCM, sealed.enc, recipient.secretKey, empty, empty, sealed.ciphertext),
    ).toThrow(SyncCryptoError);
    expect(() =>
      openBase(AES_256_GCM, sealed.enc, other.secretKey, info, empty, sealed.ciphertext),
    ).toThrow(SyncCryptoError);
    expect(() =>
      openBase(AES_256_GCM, sealed.enc, recipient.secretKey, info, empty, flipped),
    ).toThrow(SyncCryptoError);
    expect(() =>
      openBase(AES_256_GCM, badEnc, recipient.secretKey, info, empty, sealed.ciphertext),
    ).toThrow(SyncCryptoError);
  });

  it('refuses an invalid recipient key', () => {
    const notOnCurve = recipient.publicKey.slice();
    notOnCurve[64] ^= 1;
    expect(() => encapsulate(notOnCurve, new Uint8Array(32))).toThrow(SyncCryptoError);
  });
});
