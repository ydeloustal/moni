import { p256 } from '@noble/curves/nist.js';
import { equalBytes } from '../bytes';
import {
  activeDevices,
  authorKeyFor,
  deviceKey,
  DeviceLogError,
  extendsHead,
  parseStatement,
  replayDeviceLog,
} from '../deviceLog';
import { dataKeyCommitment } from '../keyWrap';
import { deriveRecoveryKeys } from '../recoveryCode';
import { appendStatement, asDevice, buildAccount, fixedBytes, makeDevice } from './fixtures';

const logError = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof DeviceLogError) return { code: error.code, seq: error.seq };
    throw error;
  }
  return undefined;
};

describe('device log', () => {
  const account = buildAccount();
  const { accountId, a, b, c, recovery, log } = account;
  const recoverySigner = { kind: 'recovery' } as const;

  it('replays creation, additions, revocation and rotation', () => {
    const state = replayDeviceLog(log);
    expect(state.epoch).toBe(2);
    expect(state.rotationPending).toBe(false);
    expect(activeDevices(state).map(d => deviceKey(d.deviceId))).toEqual(
      [a, b].map(d => deviceKey(d.record.deviceId)),
    );
    expect(state.devices[deviceKey(c.record.deviceId)]).toMatchObject({
      active: false,
      revokedAtSeq: 3,
    });
    expect(state.epochs[1].members).toHaveLength(3);
    expect(state.epochs[2].members).toHaveLength(2);
    expect(state.epochs[2].commitment).toEqual(dataKeyCommitment(accountId, 2, account.dk2));
  });

  it('keeps a revoked device as author of its past epoch only', () => {
    const state = replayDeviceLog(log);
    expect(authorKeyFor(state, 1, c.record.deviceId)).toEqual(c.record.signPublic);
    expect(() => authorKeyFor(state, 2, c.record.deviceId)).toThrow(DeviceLogError);
  });

  it('detects a modified, missing, reordered or foreign statement', () => {
    const alter = (index: number) => {
      const modified = [...log];
      modified[2] = modified[2].slice();
      modified[2][index] ^= 1;
      return modified;
    };
    expect(logError(() => replayDeviceLog(alter(62)))?.code).toBe('signature'); // created_at
    expect(logError(() => replayDeviceLog(alter(log[2].length - 70)))?.code).toBe('format'); // public key
    expect(logError(() => replayDeviceLog(alter(40)))?.code).toBe('chain'); // previous hash
    expect(logError(() => replayDeviceLog([log[0], log[2]]))).toEqual({ code: 'sequence', seq: 1 });
    expect(logError(() => replayDeviceLog([log[1], log[0]]))?.code).toBe('sequence');
    const foreign = buildAccount();
    foreign.log[0] = appendStatement(fixedBytes(16, 1), [], asDevice(a), a.secrets.signSecret, {
      kind: 'genesis',
      device: a.record,
      recoverySignPublic: recovery.signPublic,
      recoveryKemPublic: recovery.kemPublic,
      commitment: fixedBytes(32, 3),
    })[0];
    expect(logError(() => replayDeviceLog(foreign.log))?.code).toBe('account');
    expect(logError(() => replayDeviceLog([]))?.code).toBe('empty');
  });

  it('is not affected by ECDSA signature malleability', () => {
    const parsed = parseStatement(log[1]);
    const n = p256.Point.Fn.ORDER;
    const s = BigInt('0x' + Buffer.from(parsed.signature.slice(32)).toString('hex'));
    const malleated = log[1].slice();
    malleated.set(
      Buffer.from((n - s).toString(16).padStart(64, '0'), 'hex'),
      malleated.length - 32,
    );
    expect(equalBytes(malleated, log[1])).toBe(false);
    const state = replayDeviceLog([log[0], malleated, ...log.slice(2)]);
    expect(state.head.hash).toEqual(replayDeviceLog(log).head.hash);
  });

  it('refuses statements from revoked devices and devices added twice', () => {
    const byRevoked = appendStatement(accountId, log, asDevice(c), c.secrets.signSecret, {
      kind: 'add-device',
      device: makeDevice(40).record,
    });
    expect(logError(() => replayDeviceLog(byRevoked))).toEqual({ code: 'signer', seq: 5 });
    const twice = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
      kind: 'add-device',
      device: c.record,
    });
    expect(logError(() => replayDeviceLog(twice))?.code).toBe('duplicate-device');
  });

  it('requires a rotation after a revocation before adding a device', () => {
    const pending = log.slice(0, 4);
    expect(replayDeviceLog(pending).rotationPending).toBe(true);
    const added = appendStatement(accountId, pending, asDevice(a), a.secrets.signSecret, {
      kind: 'add-device',
      device: makeDevice(40).record,
    });
    expect(logError(() => replayDeviceLog(added))?.code).toBe('rotation-pending');
  });

  it('refuses a rotation that skips an epoch', () => {
    const skipped = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
      kind: 'rotate-epoch',
      epoch: 4,
      commitment: fixedBytes(32, 4),
    });
    expect(logError(() => replayDeviceLog(skipped))?.code).toBe('epoch');
  });

  it('only lets each signer do what its kind allows', () => {
    const genesisAgain = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
      kind: 'genesis',
      device: makeDevice(40).record,
      recoverySignPublic: recovery.signPublic,
      recoveryKemPublic: recovery.kemPublic,
      commitment: fixedBytes(32, 5),
    });
    expect(logError(() => replayDeviceLog(genesisAgain))?.code).toBe('genesis');
    const deviceAsRecovery = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
      kind: 'recovery-add-device',
      device: makeDevice(40).record,
    });
    expect(logError(() => replayDeviceLog(deviceAsRecovery))?.code).toBe('signer');
    const recoveryRotates = appendStatement(accountId, log, recoverySigner, recovery.signSecret, {
      kind: 'rotate-epoch',
      epoch: 3,
      commitment: fixedBytes(32, 6),
    });
    expect(logError(() => replayDeviceLog(recoveryRotates))?.code).toBe('signer');
  });

  it('supports recovery: a new device added with the code, lost devices revoked, then a rotation', () => {
    const n = makeDevice(50);
    let recovered = appendStatement(accountId, log, recoverySigner, recovery.signSecret, {
      kind: 'recovery-add-device',
      device: n.record,
    });
    recovered = appendStatement(accountId, recovered, recoverySigner, recovery.signSecret, {
      kind: 'revoke-device',
      deviceId: a.record.deviceId,
    });
    recovered = appendStatement(accountId, recovered, recoverySigner, recovery.signSecret, {
      kind: 'revoke-device',
      deviceId: b.record.deviceId,
    });
    recovered = appendStatement(accountId, recovered, asDevice(n), n.secrets.signSecret, {
      kind: 'rotate-epoch',
      epoch: 3,
      commitment: fixedBytes(32, 7),
    });
    const state = replayDeviceLog(recovered);
    expect(state.devices[deviceKey(n.record.deviceId)].addedBy).toBe('recovery');
    expect(activeDevices(state)).toHaveLength(1);
    expect(state.epoch).toBe(3);
  });

  it('retires the old recovery key when the code is renewed', () => {
    const renewed = deriveRecoveryKeys(fixedBytes(32, 222));
    let changed = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
      kind: 'change-recovery',
      recoverySignPublic: renewed.signPublic,
      recoveryKemPublic: renewed.kemPublic,
    });
    expect(replayDeviceLog(changed).rotationPending).toBe(true);
    changed = appendStatement(accountId, changed, asDevice(a), a.secrets.signSecret, {
      kind: 'rotate-epoch',
      epoch: 3,
      commitment: fixedBytes(32, 8),
    });
    const oldCode = appendStatement(accountId, changed, recoverySigner, recovery.signSecret, {
      kind: 'recovery-add-device',
      device: makeDevice(60).record,
    });
    expect(logError(() => replayDeviceLog(oldCode))?.code).toBe('signature');
  });

  it('detects a rewritten history (anti-rollback)', () => {
    const state = replayDeviceLog(log);
    const head = { seq: 2, hash: replayDeviceLog(log.slice(0, 3)).head.hash };
    expect(extendsHead(state, head)).toBe(true);
    const fork = appendStatement(accountId, log.slice(0, 2), asDevice(a), a.secrets.signSecret, {
      kind: 'add-device',
      device: makeDevice(70).record,
    });
    expect(extendsHead(replayDeviceLog(fork), head)).toBe(false);
    expect(extendsHead(replayDeviceLog(log.slice(0, 2)), head)).toBe(false);
  });
});
