/**
 * Interoperability with Web Crypto (Node's implementation): a browser must be able to read the same format
 * with NON-EXTRACTABLE keys (COMPTES_ABONNEMENTS.md § 7.6, decisions D11 and D12).
 */
import { webcrypto } from 'node:crypto';
import { p256 } from '@noble/curves/nist.js';
import { ContentType, parseVersion, sealVersion } from '../envelope';
import { ZERO_HASH } from '../format';
import { RecipientKind, dataKeyCommitment, unwrapDataKeyWithDh, wrapDataKey } from '../keyWrap';
import { ecdh, sign, verify } from '../primitives';
import { fixedBytes, makeDevice } from './fixtures';

const subtle = webcrypto.subtle;
const buffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const device = makeDevice(10);
const accountId = fixedBytes(16, 100);

describe('Web Crypto interoperability', () => {
  it('decrypts a data version with AES-256-GCM', async () => {
    const dataKey = fixedBytes(32, 102);
    const plaintext = new TextEncoder().encode('{"schemaVersion":1}');
    const parsed = parseVersion(
      sealVersion({
        header: {
          accountId,
          epoch: 1,
          versionNumber: 1,
          parentHash: ZERO_HASH,
          schemaVersion: 1,
          contentType: ContentType.BudgetStateJson,
          authorDeviceId: device.record.deviceId,
          nonce: fixedBytes(12, 300),
        },
        dataKey,
        plaintext,
        authorSignSecret: device.secrets.signSecret,
        signatureEntropy: fixedBytes(32, 301),
      }),
    );
    const key = await subtle.importKey('raw', buffer(dataKey), 'AES-GCM', false, ['decrypt']);
    const decrypted = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: buffer(parsed.header.nonce),
        additionalData: buffer(parsed.headerBytes),
        tagLength: 128,
      },
      key,
      buffer(parsed.ciphertext),
    );
    expect(new Uint8Array(decrypted)).toEqual(plaintext);
  });

  it('verifies our ECDSA signatures', async () => {
    const message = fixedBytes(100, 1);
    const publicKey = await subtle.importKey('raw', buffer(device.record.signPublic), ECDSA, true, [
      'verify',
    ]);
    const signature = sign(device.secrets.signSecret, message, fixedBytes(32, 2));
    expect(
      await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        publicKey,
        buffer(signature),
        buffer(message),
      ),
    ).toBe(true);
  });

  it('produces signatures we accept, including high-S ones, with a non-extractable key', async () => {
    const pair = await subtle.generateKey(ECDSA, false, ['sign', 'verify']);
    expect(pair.privateKey.extractable).toBe(false);
    const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
    const halfOrder = p256.Point.Fn.ORDER / 2n;
    let highS = 0;
    for (let i = 0; i < 32; i++) {
      const message = fixedBytes(50, i);
      const signature = new Uint8Array(
        await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, buffer(message)),
      );
      expect(verify(signature, message, publicRaw)).toBe(true);
      if (BigInt('0x' + Buffer.from(signature.slice(32)).toString('hex')) > halfOrder) highS++;
    }
    expect(highS).toBeGreaterThan(0);
  });

  it('computes the same ECDH secret', async () => {
    const pair = await subtle.generateKey(ECDH, false, ['deriveBits']);
    const publicRaw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
    const ours = await subtle.importKey('raw', buffer(device.record.kemPublic), ECDH, true, []);
    const theirs = new Uint8Array(
      await subtle.deriveBits({ name: 'ECDH', public: ours }, pair.privateKey, 256),
    );
    expect(theirs).toEqual(ecdh(device.secrets.kemSecret, publicRaw));
  });

  it('opens a key wrap with a non-extractable Web Crypto key', async () => {
    const pair = await subtle.generateKey(ECDH, false, ['deriveBits']);
    expect(pair.privateKey.extractable).toBe(false);
    const recipientKemPublic = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
    const browserId = fixedBytes(16, 77);
    const dataKey = fixedBytes(32, 103);
    const wrap = wrapDataKey({
      header: {
        accountId,
        epoch: 2,
        recipientKind: RecipientKind.Device,
        recipientId: browserId,
        senderDeviceId: device.record.deviceId,
      },
      dataKey,
      recipientKemPublic,
      senderSignSecret: device.secrets.signSecret,
      ephemeralSeed: fixedBytes(32, 5),
      signatureEntropy: fixedBytes(32, 6),
    });
    const computeDh = async (ephemeralPublic: Uint8Array) => {
      const ephemeral = await subtle.importKey('raw', buffer(ephemeralPublic), ECDH, true, []);
      return new Uint8Array(
        await subtle.deriveBits({ name: 'ECDH', public: ephemeral }, pair.privateKey, 256),
      );
    };
    const unwrapped = await unwrapDataKeyWithDh(
      wrap,
      {
        accountId,
        epoch: 2,
        recipientKind: RecipientKind.Device,
        recipientId: browserId,
        senderSignPublic: device.record.signPublic,
        commitment: dataKeyCommitment(accountId, 2, dataKey),
        recipientKemPublic,
      },
      computeDh,
    );
    expect(unwrapped).toEqual(dataKey);
  });
});
