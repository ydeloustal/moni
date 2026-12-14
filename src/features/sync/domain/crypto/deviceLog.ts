/**
 * Device log (docs/SYNC_PROTOCOLE.md § 7): a hash-chained list of signed statements kept by the server.
 * Every device replays it and decides on its own who belongs to the account, so the server cannot add a device
 * behind the users' back. Rotation rules (§ 9) are enforced here: a revocation or a recovery change must be
 * followed by a new epoch before any new device can be added.
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  ByteReader,
  checkLength,
  concatBytes,
  equalBytes,
  isZero,
  u16,
  u32,
  u64,
  u8,
} from './bytes';
import { SyncFormatError } from './errors';
import {
  DEVICE_RECORD_LENGTH,
  encodeDeviceRecord,
  readDeviceRecord,
  type DeviceRecord,
} from './deviceKeys';
import {
  HASH_LENGTH,
  ID_LENGTH,
  ObjectType,
  prefix,
  PUBLIC_KEY_LENGTH,
  readPrefix,
  SIGNATURE_LENGTH,
  ZERO_ID,
} from './format';
import { isValidPublicKey, sha256, sign, verify } from './primitives';

export const StatementKind = {
  Genesis: 1,
  AddDevice: 2,
  RecoveryAddDevice: 3,
  RevokeDevice: 4,
  RotateEpoch: 5,
  ChangeRecovery: 6,
} as const;

const SignerKind = { Device: 1, Recovery: 2 } as const;

export type StatementBody =
  | {
      kind: 'genesis';
      device: DeviceRecord;
      recoverySignPublic: Uint8Array;
      recoveryKemPublic: Uint8Array;
      /** Commitment of DK_1 (keyWrap.dataKeyCommitment). The first epoch is always 1. */
      commitment: Uint8Array;
    }
  | { kind: 'add-device'; device: DeviceRecord }
  | { kind: 'recovery-add-device'; device: DeviceRecord }
  | { kind: 'revoke-device'; deviceId: Uint8Array }
  | { kind: 'rotate-epoch'; epoch: number; commitment: Uint8Array }
  | { kind: 'change-recovery'; recoverySignPublic: Uint8Array; recoveryKemPublic: Uint8Array };

export type Signer = { kind: 'device'; deviceId: Uint8Array } | { kind: 'recovery' };

export interface Statement {
  accountId: Uint8Array;
  seq: number;
  /** Hash of the previous statement; 32 zero bytes for seq 0. */
  prevHash: Uint8Array;
  /** Seconds since 1970 from the device clock: informative only, never checked. */
  createdAt: number;
  signer: Signer;
  body: StatementBody;
}

export interface ParsedStatement extends Statement {
  signedBytes: Uint8Array;
  signature: Uint8Array;
  /** SHA-256 of everything before the signature (ECDSA malleability cannot change it). */
  hash: Uint8Array;
}

const KIND_CODES: Record<StatementBody['kind'], number> = {
  genesis: StatementKind.Genesis,
  'add-device': StatementKind.AddDevice,
  'recovery-add-device': StatementKind.RecoveryAddDevice,
  'revoke-device': StatementKind.RevokeDevice,
  'rotate-epoch': StatementKind.RotateEpoch,
  'change-recovery': StatementKind.ChangeRecovery,
};

function checkRecoveryKeys(signPublic: Uint8Array, kemPublic: Uint8Array): void {
  if (
    !isValidPublicKey(signPublic) ||
    !isValidPublicKey(kemPublic) ||
    equalBytes(signPublic, kemPublic)
  ) {
    throw new SyncFormatError('value', 'invalid recovery public keys');
  }
}

function encodeBody(body: StatementBody): Uint8Array {
  switch (body.kind) {
    case 'genesis':
      checkRecoveryKeys(body.recoverySignPublic, body.recoveryKemPublic);
      return concatBytes(
        encodeDeviceRecord(body.device),
        body.recoverySignPublic,
        body.recoveryKemPublic,
        u32(1),
        checkLength(body.commitment, HASH_LENGTH, 'commitment'),
      );
    case 'add-device':
    case 'recovery-add-device':
      return encodeDeviceRecord(body.device);
    case 'revoke-device':
      if (isZero(checkLength(body.deviceId, ID_LENGTH, 'device id')))
        throw new SyncFormatError('value', 'device id');
      return body.deviceId;
    case 'rotate-epoch':
      if (!Number.isInteger(body.epoch) || body.epoch < 2)
        throw new SyncFormatError('value', 'epoch');
      return concatBytes(u32(body.epoch), checkLength(body.commitment, HASH_LENGTH, 'commitment'));
    case 'change-recovery':
      checkRecoveryKeys(body.recoverySignPublic, body.recoveryKemPublic);
      return concatBytes(body.recoverySignPublic, body.recoveryKemPublic);
  }
}

function readBody(kind: number, body: Uint8Array): StatementBody {
  const reader = new ByteReader(body);
  let result: StatementBody;
  switch (kind) {
    case StatementKind.Genesis: {
      const device = readDeviceRecord(reader);
      const recoverySignPublic = reader.bytes(PUBLIC_KEY_LENGTH);
      const recoveryKemPublic = reader.bytes(PUBLIC_KEY_LENGTH);
      checkRecoveryKeys(recoverySignPublic, recoveryKemPublic);
      if (reader.u32() !== 1) throw new SyncFormatError('value', 'first epoch must be 1');
      result = {
        kind: 'genesis',
        device,
        recoverySignPublic,
        recoveryKemPublic,
        commitment: reader.bytes(HASH_LENGTH),
      };
      break;
    }
    case StatementKind.AddDevice:
      result = { kind: 'add-device', device: readDeviceRecord(reader) };
      break;
    case StatementKind.RecoveryAddDevice:
      result = { kind: 'recovery-add-device', device: readDeviceRecord(reader) };
      break;
    case StatementKind.RevokeDevice: {
      const deviceId = reader.bytes(ID_LENGTH);
      if (isZero(deviceId)) throw new SyncFormatError('value', 'device id');
      result = { kind: 'revoke-device', deviceId };
      break;
    }
    case StatementKind.RotateEpoch: {
      const epoch = reader.u32();
      if (epoch < 2) throw new SyncFormatError('value', 'epoch');
      result = { kind: 'rotate-epoch', epoch, commitment: reader.bytes(HASH_LENGTH) };
      break;
    }
    case StatementKind.ChangeRecovery: {
      const recoverySignPublic = reader.bytes(PUBLIC_KEY_LENGTH);
      const recoveryKemPublic = reader.bytes(PUBLIC_KEY_LENGTH);
      checkRecoveryKeys(recoverySignPublic, recoveryKemPublic);
      result = { kind: 'change-recovery', recoverySignPublic, recoveryKemPublic };
      break;
    }
    default:
      throw new SyncFormatError('value', 'unknown statement kind');
  }
  reader.end();
  return result;
}

function encodeUnsigned(statement: Statement): Uint8Array {
  const body = encodeBody(statement.body);
  const signer = statement.signer;
  if (signer.kind === 'device' && isZero(checkLength(signer.deviceId, ID_LENGTH, 'signer id'))) {
    throw new SyncFormatError('value', 'signer id');
  }
  return concatBytes(
    prefix(ObjectType.Statement),
    checkLength(statement.accountId, ID_LENGTH, 'account id'),
    u32(statement.seq),
    checkLength(statement.prevHash, HASH_LENGTH, 'previous hash'),
    u8(KIND_CODES[statement.body.kind]),
    u64(statement.createdAt),
    u8(signer.kind === 'device' ? SignerKind.Device : SignerKind.Recovery),
    signer.kind === 'device' ? signer.deviceId : ZERO_ID,
    u16(body.length),
    body,
  );
}

/** Encodes and signs a statement with the device key, or the recovery key for a recovery signer. */
export function signStatement(
  statement: Statement,
  signSecret: Uint8Array,
  entropy: Uint8Array,
): Uint8Array {
  const unsigned = encodeUnsigned(statement);
  return concatBytes(unsigned, sign(signSecret, unsigned, entropy));
}

/** Structure only: the signature is checked by replayDeviceLog, which knows the signer's key. */
export function parseStatement(bytes: Uint8Array): ParsedStatement {
  const reader = new ByteReader(bytes);
  readPrefix(reader, ObjectType.Statement);
  const accountId = reader.bytes(ID_LENGTH);
  const seq = reader.u32();
  const prevHash = reader.bytes(HASH_LENGTH);
  const kind = reader.u8();
  const createdAt = reader.u64();
  const signerKind = reader.u8();
  const signerId = reader.bytes(ID_LENGTH);
  let signer: Signer;
  if (signerKind === SignerKind.Device && !isZero(signerId))
    signer = { kind: 'device', deviceId: signerId };
  else if (signerKind === SignerKind.Recovery && isZero(signerId)) signer = { kind: 'recovery' };
  else throw new SyncFormatError('value', 'signer');
  const bodyLength = reader.u16();
  if (bodyLength > DEVICE_RECORD_LENGTH + 2 * PUBLIC_KEY_LENGTH + 4 + HASH_LENGTH) {
    throw new SyncFormatError('size', 'statement body');
  }
  const body = readBody(kind, reader.bytes(bodyLength));
  const signedBytes = reader.consumedSince(0);
  const signature = reader.bytes(SIGNATURE_LENGTH);
  reader.end();
  return {
    accountId,
    seq,
    prevHash,
    createdAt,
    signer,
    body,
    signedBytes,
    signature,
    hash: sha256(signedBytes),
  };
}

export type DeviceLogErrorCode =
  | 'empty'
  | 'format'
  | 'sequence'
  | 'chain'
  | 'account'
  | 'genesis'
  | 'signer'
  | 'signature'
  | 'duplicate-device'
  | 'unknown-device'
  | 'epoch'
  | 'rotation-pending';

export class DeviceLogError extends Error {
  readonly code: DeviceLogErrorCode;
  readonly seq: number;

  constructor(code: DeviceLogErrorCode, seq: number) {
    super(`Invalid device log at statement ${seq} (${code})`);
    this.name = 'DeviceLogError';
    this.code = code;
    this.seq = seq;
  }
}

export interface DeviceEntry {
  record: DeviceRecord;
  active: boolean;
  addedBy: 'genesis' | 'device' | 'recovery';
  addedAtSeq: number;
  revokedAtSeq?: number;
}

export interface EpochInfo {
  commitment: Uint8Array;
  openedAtSeq: number;
  /** Hex ids of every device active at some point during the epoch. */
  members: string[];
}

export interface DeviceLogState {
  accountId: Uint8Array;
  /** Keyed by hex device id. */
  devices: Record<string, DeviceEntry>;
  recovery: { signPublic: Uint8Array; kemPublic: Uint8Array };
  epoch: number;
  epochs: Record<number, EpochInfo>;
  /** A revocation or a recovery change waits for a new epoch: the log can be read, not written to. */
  rotationPending: boolean;
  head: { seq: number; hash: Uint8Array };
  hashes: Uint8Array[];
}

export const deviceKey = (deviceId: Uint8Array): string => bytesToHex(deviceId);

const ALLOWED_SIGNERS: Record<StatementBody['kind'], readonly Signer['kind'][]> = {
  genesis: ['device'],
  'add-device': ['device'],
  'recovery-add-device': ['recovery'],
  'revoke-device': ['device', 'recovery'],
  'rotate-epoch': ['device'],
  'change-recovery': ['device'],
};

const ALLOWED_WHILE_PENDING: readonly StatementBody['kind'][] = [
  'revoke-device',
  'change-recovery',
  'recovery-add-device',
  'rotate-epoch',
];

function applyGenesis(statement: ParsedStatement): DeviceLogState {
  const fail = (code: DeviceLogErrorCode) => new DeviceLogError(code, 0);
  const { body, signer } = statement;
  if (body.kind !== 'genesis' || !isZero(statement.prevHash)) throw fail('genesis');
  if (signer.kind !== 'device' || !equalBytes(signer.deviceId, body.device.deviceId))
    throw fail('signer');
  if (!verify(statement.signature, statement.signedBytes, body.device.signPublic))
    throw fail('signature');
  const id = deviceKey(body.device.deviceId);
  return {
    accountId: statement.accountId,
    devices: { [id]: { record: body.device, active: true, addedBy: 'genesis', addedAtSeq: 0 } },
    recovery: { signPublic: body.recoverySignPublic, kemPublic: body.recoveryKemPublic },
    epoch: 1,
    epochs: { 1: { commitment: body.commitment, openedAtSeq: 0, members: [id] } },
    rotationPending: false,
    head: { seq: 0, hash: statement.hash },
    hashes: [statement.hash],
  };
}

function signerKey(state: DeviceLogState, signer: Signer, seq: number): Uint8Array {
  if (signer.kind === 'recovery') return state.recovery.signPublic;
  const entry = state.devices[deviceKey(signer.deviceId)];
  if (!entry || !entry.active) throw new DeviceLogError('signer', seq);
  return entry.record.signPublic;
}

function apply(state: DeviceLogState, statement: ParsedStatement): void {
  const { seq, body } = statement;
  const fail = (code: DeviceLogErrorCode) => new DeviceLogError(code, seq);
  if (!equalBytes(statement.accountId, state.accountId)) throw fail('account');
  if (!equalBytes(statement.prevHash, state.head.hash)) throw fail('chain');
  if (body.kind === 'genesis') throw fail('genesis');
  if (!ALLOWED_SIGNERS[body.kind].includes(statement.signer.kind)) throw fail('signer');
  if (
    !verify(statement.signature, statement.signedBytes, signerKey(state, statement.signer, seq))
  ) {
    throw fail('signature');
  }
  if (state.rotationPending && !ALLOWED_WHILE_PENDING.includes(body.kind))
    throw fail('rotation-pending');

  switch (body.kind) {
    case 'add-device':
    case 'recovery-add-device': {
      const id = deviceKey(body.device.deviceId);
      if (state.devices[id]) throw fail('duplicate-device');
      state.devices[id] = {
        record: body.device,
        active: true,
        addedBy: body.kind === 'add-device' ? 'device' : 'recovery',
        addedAtSeq: seq,
      };
      state.epochs[state.epoch].members.push(id);
      break;
    }
    case 'revoke-device': {
      const entry = state.devices[deviceKey(body.deviceId)];
      if (!entry || !entry.active) throw fail('unknown-device');
      entry.active = false;
      entry.revokedAtSeq = seq;
      state.rotationPending = true;
      break;
    }
    case 'rotate-epoch': {
      if (body.epoch !== state.epoch + 1) throw fail('epoch');
      state.epoch = body.epoch;
      state.epochs[body.epoch] = {
        commitment: body.commitment,
        openedAtSeq: seq,
        members: Object.keys(state.devices).filter(id => state.devices[id].active),
      };
      state.rotationPending = false;
      break;
    }
    case 'change-recovery':
      state.recovery = { signPublic: body.recoverySignPublic, kemPublic: body.recoveryKemPublic };
      state.rotationPending = true;
      break;
  }
}

/** Replays the whole log; throws DeviceLogError at the first statement that breaks a rule. */
export function replayDeviceLog(statements: Uint8Array[]): DeviceLogState {
  if (statements.length === 0) throw new DeviceLogError('empty', 0);
  let state: DeviceLogState | undefined;
  statements.forEach((bytes, index) => {
    let statement: ParsedStatement;
    try {
      statement = parseStatement(bytes);
    } catch (error) {
      if (error instanceof SyncFormatError) throw new DeviceLogError('format', index);
      throw error;
    }
    if (statement.seq !== index) throw new DeviceLogError('sequence', index);
    if (!state) {
      state = applyGenesis(statement);
      return;
    }
    apply(state, statement);
    state.head = { seq: index, hash: statement.hash };
    state.hashes.push(statement.hash);
  });
  return state as DeviceLogState;
}

/** Fields of the next statement to append. */
export const nextPosition = (state: DeviceLogState) => ({
  accountId: state.accountId,
  seq: state.head.seq + 1,
  prevHash: state.head.hash,
});

/** Anti-rollback: the new log must contain the last head this device accepted, at the same position. */
export const extendsHead = (
  state: DeviceLogState,
  previous: { seq: number; hash: Uint8Array },
): boolean =>
  previous.seq <= state.head.seq && equalBytes(state.hashes[previous.seq], previous.hash);

export const activeDevices = (state: DeviceLogState): DeviceRecord[] =>
  Object.values(state.devices)
    .filter(entry => entry.active)
    .map(entry => entry.record);

/**
 * Signing key of a device that was active during `epoch` (author of a version, sender of a key wrap).
 * The caller also refuses NEW versions whose epoch is not the current one.
 */
export function authorKeyFor(
  state: DeviceLogState,
  epoch: number,
  deviceId: Uint8Array,
): Uint8Array {
  const id = deviceKey(deviceId);
  const info = state.epochs[epoch];
  if (!info || !info.members.includes(id))
    throw new DeviceLogError('unknown-device', state.head.seq);
  return state.devices[id].record.signPublic;
}
