/** Deterministic inputs for the sync crypto tests and vectors. Never use fixed "randomness" outside tests. */
import { createDevice } from '../deviceKeys';
import {
  nextPosition,
  replayDeviceLog,
  signStatement,
  type Signer,
  type StatementBody,
} from '../deviceLog';
import { ZERO_HASH } from '../format';
import { dataKeyCommitment } from '../keyWrap';
import { deriveRecoveryKeys } from '../recoveryCode';

/** Distinct, reproducible bytes for each seed. */
export const fixedBytes = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (seed * 31 + i * 7 + 1) & 0xff);

export const makeDevice = (seed: number) =>
  createDevice({
    deviceId: fixedBytes(16, seed),
    signSeed: fixedBytes(48, seed + 1),
    kemSeed: fixedBytes(48, seed + 2),
  });

export type TestDevice = ReturnType<typeof makeDevice>;

export const CREATED_AT = 1_797_000_000; // 2026-12-10, informative only

/** Appends a statement signed by `signSecret`, at the next position of the log. */
export function appendStatement(
  accountId: Uint8Array,
  log: Uint8Array[],
  signer: Signer,
  signSecret: Uint8Array,
  body: StatementBody,
): Uint8Array[] {
  const position =
    log.length === 0
      ? { accountId, seq: 0, prevHash: ZERO_HASH }
      : nextPosition(replayDeviceLog(log));
  const statement = signStatement(
    { ...position, createdAt: CREATED_AT + log.length, signer, body },
    signSecret,
    fixedBytes(32, 500 + log.length),
  );
  return [...log, statement];
}

export const asDevice = (device: TestDevice): Signer => ({
  kind: 'device',
  deviceId: device.record.deviceId,
});

/**
 * Account with three devices: A creates it, A adds B, B adds C, A revokes C, B rotates to epoch 2.
 */
export function buildAccount() {
  const accountId = fixedBytes(16, 100);
  const recoveryKey = fixedBytes(32, 101);
  const recovery = deriveRecoveryKeys(recoveryKey);
  const a = makeDevice(10);
  const b = makeDevice(20);
  const c = makeDevice(30);
  const dk1 = fixedBytes(32, 102);
  const dk2 = fixedBytes(32, 103);
  let log: Uint8Array[] = [];
  log = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
    kind: 'genesis',
    device: a.record,
    recoverySignPublic: recovery.signPublic,
    recoveryKemPublic: recovery.kemPublic,
    commitment: dataKeyCommitment(accountId, 1, dk1),
  });
  log = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
    kind: 'add-device',
    device: b.record,
  });
  log = appendStatement(accountId, log, asDevice(b), b.secrets.signSecret, {
    kind: 'add-device',
    device: c.record,
  });
  log = appendStatement(accountId, log, asDevice(a), a.secrets.signSecret, {
    kind: 'revoke-device',
    deviceId: c.record.deviceId,
  });
  log = appendStatement(accountId, log, asDevice(b), b.secrets.signSecret, {
    kind: 'rotate-epoch',
    epoch: 2,
    commitment: dataKeyCommitment(accountId, 2, dk2),
  });
  return { accountId, recoveryKey, recovery, a, b, c, dk1, dk2, log };
}
