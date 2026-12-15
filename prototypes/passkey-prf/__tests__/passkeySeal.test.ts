/**
 * PROTOTYPE tests (docs/PROTOTYPE_PASSKEY_PRF.md).
 *
 * The passkey itself is modelled by the CTAP2 hmac-secret computation, checked first against the official
 * WebAuthn L3 test vectors (§ 16.17.1): output = HMAC-SHA-256(CredRandom, SHA-256("WebAuthn PRF" ‖ 0 ‖ input)).
 * A "synced passkey" is the same CredRandom on two devices; "another passkey" is another CredRandom.
 */
import { webcrypto } from 'node:crypto';
import { SyncCryptoError, SyncFormatError } from '@/features/sync/domain/crypto/errors';
import { hmacSha256 } from '@/features/sync/domain/crypto/primitives';
import {
  derivePasskeyWrapKey,
  MAX_CREDENTIAL_ID_LENGTH,
  openWithPasskey,
  parsePasskeySeal,
  passkeyPrfInput,
  passkeySealLength,
  sealWithPasskey,
  webauthnPrfSalt,
} from '../src/passkeySeal';
import {
  creationOptionsJson,
  fromBase64Url,
  readPrfResponse,
  requestOptionsJson,
  toBase64Url,
} from '../src/webauthnJson';

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (text: string): Uint8Array =>
  Uint8Array.from(text.match(/../g) ?? [], pair => parseInt(pair, 16));
const fixed = (length: number, start: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (start + i) & 255);
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A passkey as hmac-secret computes it (one CredRandom per user-verification state). */
const passkey = (credRandom: Uint8Array) => (input: Uint8Array) =>
  hmacSha256(credRandom, webauthnPrfSalt(input));

describe('WebAuthn L3 PRF test vectors (§ 16.17.1.2)', () => {
  const seed = utf8('WebAuthn PRF test vectors');
  const evalFirst = new Uint8Array([...seed, 0x02]);
  const evalSecond = new Uint8Array([...seed, 0x03]);
  const credRandom = fromHex('437e065e723a98b2f08f39d8baf7c53ecb3c363c5e5104bdaaf5d5ca2e028154');

  it('computes the client salts', () => {
    expect(hex(evalFirst)).toBe('576562417574686e20505246207465737420766563746f727302');
    expect(hex(webauthnPrfSalt(evalFirst))).toBe(
      '527413ebb48293772df30f031c5ac4650c7de14bf9498671ae163447b6a772b3',
    );
    expect(hex(webauthnPrfSalt(evalSecond))).toBe(
      'd68ac03329a10ee5e0ec834492bb9a96a0e547baf563bf78ccbe8789b22e776b',
    );
  });

  it('models the authenticator outputs', () => {
    expect(hex(passkey(credRandom)(evalFirst))).toBe(
      '3c33e07d202c3b029cc21f1722767021bf27d595933b3d2b6a1b9d5dddc77fae',
    );
    expect(hex(passkey(credRandom)(evalSecond))).toBe(
      'a62a8773b19cda90d7ed4ef72a80a804320dbd3997e2f663805ad1fd3293d50b',
    );
  });
});

describe('recovery key sealed by a passkey (prototype)', () => {
  const accountId = fixed(16, 1);
  const credentialId = fixed(20, 50);
  const recoveryKey = fixed(32, 200);
  const nonce = fixed(12, 7);
  const prfOutput = fixed(32, 100);

  it('matches the frozen vectors', () => {
    expect(hex(passkeyPrfInput(accountId))).toBe(
      hex(utf8('MNSY/1/passkey-prf-input')) + '0001' + '0102030405060708090a0b0c0d0e0f10',
    );
    expect(hex(derivePasskeyWrapKey(prfOutput, accountId, credentialId))).toBe(
      '8a8ceb386882515115bf6c2f7cda9425b6717af4a9466076bf8fd5e5a7ba21db',
    );
    const sealed = sealWithPasskey({ accountId, credentialId, recoveryKey, prfOutput, nonce });
    expect(hex(sealed)).toBe(
      // Object type 7 (6 is RecoveryShare): the type byte is in the header and the AAD, hence the tag.
      '4d4e53590107010102030405060708090a0b0c0d0e0f1001001432333435363738393a3b3c3d3e3f40414243444507' +
        '08090a0b0c0d0e0f101112e8878cfa1232f907ec0e82e0d7c68d4e104f5cd6fcd7d13d0ac2557033c6138175f574' +
        '5850669c186e2826e5eebcbb59',
    );
    expect(sealed).toHaveLength(passkeySealLength(20));
    expect(passkeySealLength(20)).toBe(106); // the 84 bytes of a password seal + 2 + 20
  });

  it('opens on a second device with the same synced passkey, not with another passkey', () => {
    const credRandom = fixed(32, 30);
    const phoneA = passkey(credRandom);
    const phoneB = passkey(credRandom.slice()); // same passkey, synchronized by its provider
    const otherPasskey = passkey(fixed(32, 31));
    const withoutUv = passkey(fixed(32, 32)); // hmac-secret's CredRandomWithoutUV

    const input = passkeyPrfInput(accountId);
    const sealed = sealWithPasskey({
      accountId,
      credentialId,
      recoveryKey,
      prfOutput: phoneA(input),
      nonce,
    });

    const parsed = parsePasskeySeal(sealed);
    expect(parsed.credentialId).toEqual(credentialId);
    expect(openWithPasskey(sealed, { accountId, prfOutput: phoneB(input) })).toEqual(recoveryKey);
    for (const prf of [otherPasskey, withoutUv]) {
      expect(() => openWithPasskey(sealed, { accountId, prfOutput: prf(input) })).toThrow(
        SyncCryptoError,
      );
    }
    // Another account: another PRF input, so another secret, even with the same passkey.
    const otherAccount = fixed(16, 90);
    expect(hex(phoneA(passkeyPrfInput(otherAccount)))).not.toBe(hex(phoneA(input)));
    expect(() =>
      openWithPasskey(sealed, { accountId: otherAccount, prfOutput: phoneA(input) }),
    ).toThrow(SyncCryptoError);
  });

  it('can be opened by an independent implementation (Web Crypto HKDF + AES-GCM)', async () => {
    const subtle = webcrypto.subtle;
    const sealed = sealWithPasskey({ accountId, credentialId, recoveryKey, prfOutput, nonce });
    const parsed = parsePasskeySeal(sealed);
    const ikm = await subtle.importKey('raw', prfOutput.slice(), 'HKDF', false, ['deriveKey']);
    const info = new Uint8Array([
      ...utf8('MNSY/1/passkey-wrap-key'),
      0,
      ...accountId,
      ...credentialId,
    ]);
    const key = await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
      ikm,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: parsed.nonce.slice(), additionalData: parsed.header.slice() },
      key,
      parsed.ciphertext.slice(),
    );
    expect(new Uint8Array(plain)).toEqual(recoveryKey);
  });

  it('detects any modification of the block (header is associated data)', () => {
    const sealed = sealWithPasskey({ accountId, credentialId, recoveryKey, prfOutput, nonce });
    for (let index = 7; index < sealed.length; index++) {
      // Seal version and credential id length: format errors, checked below.
      if (index >= 23 && index <= 25) continue;
      const tampered = sealed.slice();
      tampered[index] ^= 1;
      const fn = () =>
        openWithPasskey(tampered, { accountId: parsePasskeySeal(tampered).accountId, prfOutput });
      expect(fn).toThrow(SyncCryptoError);
    }
  });

  it('refuses malformed blocks and inputs', () => {
    const sealed = sealWithPasskey({ accountId, credentialId, recoveryKey, prfOutput, nonce });
    const withByte = (index: number, value: number) => {
      const copy = sealed.slice();
      copy[index] = value;
      return copy;
    };
    expect(() => parsePasskeySeal(sealed.slice(0, -1))).toThrow(SyncFormatError);
    expect(() => parsePasskeySeal(new Uint8Array([...sealed, 0]))).toThrow(SyncFormatError);
    expect(() => parsePasskeySeal(withByte(5, 5))).toThrow(SyncFormatError); // recovery seal type
    expect(() => parsePasskeySeal(withByte(23, 2))).toThrow(SyncFormatError); // seal version
    expect(() => parsePasskeySeal(withByte(25, 0))).toThrow(SyncFormatError); // empty credential id
    expect(() => parsePasskeySeal(withByte(25, 21))).toThrow(SyncFormatError); // length mismatch
    expect(() =>
      sealWithPasskey({
        accountId,
        credentialId: new Uint8Array(0),
        recoveryKey,
        prfOutput,
        nonce,
      }),
    ).toThrow(SyncFormatError);
    expect(() =>
      sealWithPasskey({
        accountId,
        credentialId: new Uint8Array(MAX_CREDENTIAL_ID_LENGTH + 1),
        recoveryKey,
        prfOutput,
        nonce,
      }),
    ).toThrow(SyncFormatError);
    const longId = fixed(MAX_CREDENTIAL_ID_LENGTH, 3);
    const longSeal = sealWithPasskey({
      accountId,
      credentialId: longId,
      recoveryKey,
      prfOutput,
      nonce,
    });
    expect(openWithPasskey(longSeal, { accountId, prfOutput })).toEqual(recoveryKey);
    // A provider bug returning 16 bytes or zeros must never become a key.
    for (const bad of [new Uint8Array(32), fixed(16, 1)]) {
      expect(() =>
        sealWithPasskey({ accountId, credentialId, recoveryKey, prfOutput: bad, nonce }),
      ).toThrow(SyncFormatError);
    }
  });
});

describe('WebAuthn JSON (prototype bridge format)', () => {
  it('encodes base64url like Node and refuses invalid text', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = fixed(length, length * 7);
      const encoded = toBase64Url(bytes);
      expect(encoded).toBe(Buffer.from(bytes).toString('base64url'));
      expect(fromBase64Url(encoded)).toEqual(bytes);
      expect(fromBase64Url(encoded + '='.repeat((4 - (encoded.length % 4)) % 4))).toEqual(bytes);
    }
    for (const bad of ['a', 'ab+c', 'ab/c', 'ab c', 'abcde']) {
      expect(() => fromBase64Url(bad)).toThrow();
    }
  });

  it('builds options with PRF, discoverable passkey and required user verification', () => {
    const prfInput = passkeyPrfInput(fixed(16, 1));
    const create = creationOptionsJson({
      rpId: 'ydeloustal.fr',
      rpName: 'Moni',
      userId: fixed(16, 9),
      userName: 'test@example.com',
      challenge: fixed(32, 0),
      prfInput,
      excludeCredentialIds: [fixed(20, 50)],
    });
    expect(create.authenticatorSelection).toEqual({
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    });
    expect(fromBase64Url(create.extensions.prf.eval.first)).toEqual(prfInput);
    expect(create.excludeCredentials).toEqual([
      { type: 'public-key', id: toBase64Url(fixed(20, 50)) },
    ]);
    const get = requestOptionsJson({
      rpId: 'ydeloustal.fr',
      challenge: fixed(32, 0),
      credentialIds: [fixed(20, 50)],
      prfInput,
    });
    expect(get.userVerification).toBe('required');
    expect(get.allowCredentials).toHaveLength(1);
    expect(fromBase64Url(get.extensions.prf.eval.first)).toEqual(prfInput);
  });

  it('reads registration and authentication responses from every bridge', () => {
    const id = toBase64Url(fixed(20, 50));
    const first = toBase64Url(fixed(32, 100));
    // Android Credential Manager (registrationResponseJson), PRF evaluated at creation.
    expect(
      readPrfResponse(
        JSON.stringify({
          id,
          rawId: id,
          type: 'public-key',
          response: {},
          clientExtensionResults: { prf: { enabled: true, results: { first } } },
        }),
      ),
    ).toEqual({ credentialId: fixed(20, 50), prfEnabled: true, prfFirst: fixed(32, 100) });
    // Provider supporting PRF only at authentication (e.g. Samsung Pass according to field reports).
    expect(readPrfResponse({ id, clientExtensionResults: { prf: { enabled: true } } })).toEqual({
      credentialId: fixed(20, 50),
      prfEnabled: true,
      prfFirst: null,
    });
    // Provider without PRF: no extension output at all.
    expect(readPrfResponse({ id, rawId: id, clientExtensionResults: {} })).toEqual({
      credentialId: fixed(20, 50),
      prfEnabled: null,
      prfFirst: null,
    });
    // Byte array (some bridges) and padded base64url.
    expect(
      readPrfResponse({
        rawId: `${id}=`,
        clientExtensionResults: { prf: { results: { first: Array.from(fixed(32, 100)) } } },
      }).prfFirst,
    ).toEqual(fixed(32, 100));
    expect(() => readPrfResponse({ clientExtensionResults: {} })).toThrow('Missing credential id');
  });
});
