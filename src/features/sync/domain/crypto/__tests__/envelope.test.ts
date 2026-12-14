import { concatBytes } from '../bytes';
import {
  ContentType,
  openVersion,
  parseVersion,
  sealVersion,
  type VersionHeader,
} from '../envelope';
import { SyncCryptoError, SyncFormatError } from '../errors';
import { ZERO_HASH } from '../format';
import { sha256 } from '../primitives';
import { fixedBytes, makeDevice } from './fixtures';

const author = makeDevice(10);
const other = makeDevice(20);
const accountId = fixedBytes(16, 100);
const dataKey = fixedBytes(32, 102);
const plaintext = new TextEncoder().encode('{"schemaVersion":1,"note":"Épargne vacances"}');

const header = (overrides: Partial<VersionHeader> = {}): VersionHeader => ({
  accountId,
  epoch: 1,
  versionNumber: 1,
  parentHash: ZERO_HASH,
  schemaVersion: 1,
  contentType: ContentType.BudgetStateJson,
  authorDeviceId: author.record.deviceId,
  nonce: fixedBytes(12, 300),
  ...overrides,
});

const seal = (overrides: Partial<VersionHeader> = {}) =>
  sealVersion({
    header: header(overrides),
    dataKey,
    plaintext,
    authorSignSecret: author.secrets.signSecret,
    signatureEntropy: fixedBytes(32, 301),
  });

const open = (
  bytes: Uint8Array,
  input: Partial<{ dataKey: Uint8Array; authorSignPublic: Uint8Array }> = {},
) =>
  openVersion(bytes, { accountId, dataKey, authorSignPublic: author.record.signPublic, ...input });

describe('data version envelope', () => {
  const sealed = seal();

  it('round-trips and exposes the header', () => {
    const opened = open(sealed);
    expect(opened.plaintext).toEqual(plaintext);
    expect(opened.header.versionNumber).toBe(1);
    expect(sealed.length).toBe(94 + plaintext.length + 16 + 64);
  });

  it('hashes the header and ciphertext, not the signature', () => {
    const parsed = parseVersion(sealed);
    expect(parsed.hash).toEqual(sha256(concatBytes(parsed.headerBytes, parsed.ciphertext)));
  });

  it('gives a different ciphertext with another nonce', () => {
    const again = parseVersion(seal({ nonce: fixedBytes(12, 999) }));
    expect(again.ciphertext).not.toEqual(parseVersion(sealed).ciphertext);
  });

  it('refuses unknown format version, object type, suite or magic', () => {
    const cases: [number, string][] = [
      [0, 'magic'],
      [4, 'version'],
      [5, 'type'],
      [6, 'suite'],
    ];
    for (const [index, code] of cases) {
      const bytes = sealed.slice();
      bytes[index] ^= 0x02;
      expect(() => open(bytes)).toThrow(expect.objectContaining({ code }));
    }
  });

  it('fails authentication when any authenticated byte changes', () => {
    // Offsets: epoch 23, schema 63, author 70, nonce 85, ciphertext 95, tag, signature (last byte).
    for (const index of [23, 63, 70, 85, 95, sealed.length - 70, sealed.length - 1]) {
      const bytes = sealed.slice();
      bytes[index] ^= 0x01;
      expect(() => open(bytes)).toThrow(SyncCryptoError);
    }
  });

  it('fails with another data key or another author key', () => {
    expect(() => open(sealed, { dataKey: fixedBytes(32, 1) })).toThrow(SyncCryptoError);
    expect(() => open(sealed, { authorSignPublic: other.record.signPublic })).toThrow(
      SyncCryptoError,
    );
  });

  it('refuses a version of another account', () => {
    expect(() =>
      openVersion(sealed, {
        accountId: fixedBytes(16, 1),
        dataKey,
        authorSignPublic: author.record.signPublic,
      }),
    ).toThrow(SyncFormatError);
  });

  it('enforces structural rules on the header', () => {
    expect(() => seal({ versionNumber: 2 })).toThrow(SyncFormatError); // version 2 needs a parent
    expect(() => seal({ parentHash: fixedBytes(32, 5) })).toThrow(SyncFormatError); // version 1 has none
    expect(() => seal({ epoch: 0 })).toThrow(SyncFormatError);
    expect(() => seal({ nonce: fixedBytes(11, 1) })).toThrow(SyncFormatError);
    expect(() => seal({ contentType: 2 })).toThrow(SyncFormatError);
    expect(seal({ versionNumber: 2, parentHash: parseVersion(sealed).hash })).toBeInstanceOf(
      Uint8Array,
    );
  });

  it('refuses truncated data', () => {
    expect(() => open(sealed.slice(0, 120))).toThrow(SyncFormatError);
  });
});
