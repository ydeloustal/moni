/**
 * Draft test vectors of format 1 (docs/SYNC_PROTOCOLE.md § 13), built from fixed inputs.
 * Another implementation (server, Web Crypto client) must reproduce or accept them.
 * While the format is a draft, regenerate with: MONI_WRITE_SYNC_VECTORS=1 npx jest vectors
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex } from '@noble/hashes/utils.js';
import { ContentType, parseVersion, sealVersion } from '../envelope';
import { replayDeviceLog } from '../deviceLog';
import { encodePairingOffer } from '../deviceKeys';
import { ZERO_HASH } from '../format';
import { RecipientKind, wrapDataKey } from '../keyWrap';
import { encodeRecoveryCode } from '../recoveryCode';
import { buildAccount, fixedBytes, type TestDevice } from './fixtures';

const FILE = join(__dirname, 'vectors.v1.json');
const hex = bytesToHex;

function buildVectors() {
  const account = buildAccount();
  const { accountId, a, b, dk2 } = account;
  const state = replayDeviceLog(account.log);
  const deviceVector = (device: TestDevice, seed: number) => ({
    deviceIdSeed: seed,
    deviceId: hex(device.record.deviceId),
    signPublic: hex(device.record.signPublic),
    kemPublic: hex(device.record.kemPublic),
    pairingOffer: hex(
      encodePairingOffer({ record: device.record, secret: fixedBytes(32, seed + 3) }),
    ),
  });
  const wrap = wrapDataKey({
    header: {
      accountId,
      epoch: 2,
      recipientKind: RecipientKind.Device,
      recipientId: a.record.deviceId,
      senderDeviceId: b.record.deviceId,
    },
    dataKey: dk2,
    recipientKemPublic: a.record.kemPublic,
    senderSignSecret: b.secrets.signSecret,
    ephemeralSeed: fixedBytes(32, 600),
    signatureEntropy: fixedBytes(32, 601),
  });
  const plaintext = '{"schemaVersion":1,"note":"Épargne vacances"}';
  const version = sealVersion({
    header: {
      accountId,
      epoch: 2,
      versionNumber: 1,
      parentHash: ZERO_HASH,
      schemaVersion: 1,
      contentType: ContentType.BudgetStateJson,
      authorDeviceId: b.record.deviceId,
      nonce: fixedBytes(12, 602),
    },
    dataKey: dk2,
    plaintext: new TextEncoder().encode(plaintext),
    authorSignSecret: b.secrets.signSecret,
    signatureEntropy: fixedBytes(32, 603),
  });
  return {
    status: 'draft — may change until the cryptographic review (docs/SYNC_PROTOCOLE.md § 14)',
    format: 1,
    suite: 1,
    inputs:
      'fixedBytes(length, seed) in __tests__/fixtures.ts: byte i = (seed * 31 + i * 7 + 1) & 0xff',
    recovery: {
      recoveryKey: hex(account.recoveryKey),
      code: encodeRecoveryCode(account.recoveryKey),
      signPublic: hex(account.recovery.signPublic),
      kemPublic: hex(account.recovery.kemPublic),
    },
    devices: { a: deviceVector(a, 10), b: deviceVector(b, 20), c: deviceVector(account.c, 30) },
    deviceLog: {
      accountId: hex(accountId),
      statements: account.log.map(hex),
      headHash: hex(state.head.hash),
      epoch: state.epoch,
    },
    keyWrap: { dataKey: hex(dk2), epoch: 2, sender: 'b', recipient: 'a', bytes: hex(wrap) },
    version: {
      plaintext,
      dataKey: hex(dk2),
      bytes: hex(version),
      hash: hex(parseVersion(version).hash),
    },
  };
}

describe('format 1 test vectors (draft)', () => {
  it('are reproduced by this implementation', () => {
    const vectors = buildVectors();
    if (process.env.MONI_WRITE_SYNC_VECTORS === '1') {
      writeFileSync(FILE, JSON.stringify(vectors, null, 2) + '\n');
    }
    expect(vectors).toEqual(JSON.parse(readFileSync(FILE, 'utf8')));
  });
});
