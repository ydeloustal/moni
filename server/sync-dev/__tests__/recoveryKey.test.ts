/**
 * The account's recovery key kept by every linked device (SYNC_PROTOCOLE § 17,
 * docs/ARCHITECTURE_CLES_COMPTE.md step 2): shared under the data key, learned by approved devices,
 * replaced ONCE for devices linked before it (only when every lock can be redone), replaced at each
 * revocation. Production rules (one account per user), in-memory server. Fictitious data only.
 * @jest-environment node
 */
import { bytesToHex } from '@noble/hashes/utils.js';
import { encodeBinary } from '@/features/sync/domain/api';
import { createDevice } from '@/features/sync/domain/crypto/deviceKeys';
import {
  nextPosition,
  replayDeviceLog,
  signStatement,
} from '@/features/sync/domain/crypto/deviceLog';
import { SyncCryptoError } from '@/features/sync/domain/crypto/errors';
import { parseKeyWrap, RecipientKind, unwrapDataKey } from '@/features/sync/domain/crypto/keyWrap';
import { derivePasswordKeys } from '@/features/sync/domain/crypto/passwordKeys';
import {
  decodeRecoveryCode,
  deriveRecoveryKeys,
  encodeRecoveryCode,
} from '@/features/sync/domain/crypto/recoveryCode';
import {
  openRecoveryShare,
  parseRecoveryShare,
  sealRecoveryShare,
} from '@/features/sync/domain/crypto/recoveryShare';
import { ZERO_ID } from '@/features/sync/domain/crypto/format';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore, type SyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import { utf8 } from '@/features/sync/domain/crypto/bytes';
import { fictitiousBudget, FICTITIOUS_MARKER } from '../fictitiousBudget';
import { createDevSyncServer, storeContains, type DevSyncServer } from '../handler';

const TODAY = '2026-12-15';
const SERVER_ID = 'moni-sync-test';
const FAST = { N: 2 ** 4, r: 8, p: 1 };

function seededRandom(seed: number) {
  let x = seed;
  return (length: number) =>
    Uint8Array.from({ length }, () => {
      x = (x * 1103515245 + 12345) >>> 0;
      return (x >>> 16) & 0xff;
    });
}

const roundTrip = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);

function setup() {
  const now = () => Date.UTC(2026, 11, 15, 9);
  const server = createDevSyncServer({
    serverId: SERVER_ID,
    random: seededRandom(1),
    now,
    requireUser: true,
  });
  const transport: SyncTransport = async request =>
    roundTrip(await server.handle(roundTrip(request), { userId: 'alice' }));
  const client = (seed: number, store: SyncStore = memorySyncStore()) =>
    createSyncClient({
      transport,
      store,
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  return { server, client, transport };
}

const keys = (password: string) => derivePasswordKeys('alice@moni.test', password, FAST);
const account = (server: DevSyncServer) => [...server.store.accounts.values()][0];

/** A device linked before 15/12/2026: it never kept the recovery key, and no block shares it. */
async function legacy(server: DevSyncServer, store: SyncStore) {
  const { recoveryKey: _dropped, ...device } = (await store.loadDevice())!;
  await store.saveDevice(device);
  account(server).recoveryShare = null;
}

/** A new device added by a request approved on `approver` (6-digit code compared). */
async function approve(
  approver: ReturnType<ReturnType<typeof setup>['client']>,
  newcomer: ReturnType<ReturnType<typeof setup>['client']>,
) {
  await newcomer.requestDevice();
  await newcomer.checkDeviceRequest();
  await approver.deviceRequests();
  await newcomer.checkDeviceRequest();
  const [ready] = await approver.deviceRequests();
  await approver.approveDeviceRequest(ready.id);
  expect(await newcomer.checkDeviceRequest()).toEqual({ state: 'paired' });
}

describe('recovery key kept by the devices', () => {
  it('is kept by the first device and shared under the data key, never in clear', async () => {
    const { server, client } = setup();
    const store = memorySyncStore();
    const phone = client(11, store);
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY));
    expect(encodeRecoveryCode((await store.loadDevice())!.recoveryKey!)).toBe(recoveryCode);
    expect(await phone.recoveryCode()).toBe(recoveryCode);
    const share = account(server).recoveryShare!;
    expect(parseRecoveryShare(share).epoch).toBe(1);
    const rk = decodeRecoveryCode(recoveryCode);
    expect(storeContains(server.store, rk)).toBe(false);
    expect(storeContains(server.store, utf8(FICTITIOUS_MARKER))).toBe(false);
  });

  it('is learned by a device approved by another one (Google account), without a new code', async () => {
    const { server, client } = setup();
    const phone = client(11);
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY));
    const laptop = client(22);
    await approve(phone, laptop);
    expect(await laptop.recoveryCode()).toBeNull();
    expect(await laptop.ensureRecoveryKey({ passwordAccount: false, mayRotate: false })).toEqual({
      state: 'ok',
    });
    expect(await laptop.recoveryCode()).toBe(recoveryCode);
    expect(account(server).logState.epoch).toBe(1);
  });

  it('is re-shared under each new data key, so devices added later learn it too', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY), { sealWith: wrapKey });
    const tablet = client(22);
    await tablet.joinWithPassword(wrapKey);
    await tablet.leave();
    // The phone completes the rotation (new data key) and shares the same key under it.
    await phone.sync(fictitiousBudget(TODAY), TODAY);
    expect(account(server).logState.epoch).toBe(2);
    expect(parseRecoveryShare(account(server).recoveryShare!).epoch).toBe(2);
    const laptop = client(33);
    await approve(phone, laptop);
    await laptop.ensureRecoveryKey({ passwordAccount: true, mayRotate: false });
    expect(await laptop.recoveryCode()).toBe(await phone.recoveryCode());
  });
});

describe('devices linked before the recovery key was kept (migration)', () => {
  it('Google account: one device replaces it once, the others learn it, no ping-pong', async () => {
    const { server, client } = setup();
    const phoneStore = memorySyncStore();
    const phone = client(11, phoneStore);
    const { recoveryCode: oldCode } = await phone.createAccount(fictitiousBudget(TODAY));
    const tabletStore = memorySyncStore();
    const tablet = client(22, tabletStore);
    await approve(phone, tablet);
    await legacy(server, phoneStore);
    await legacy(server, tabletStore);

    // In the background (mayRotate false): nothing is replaced.
    expect(await phone.ensureRecoveryKey({ passwordAccount: false, mayRotate: false })).toEqual({
      state: 'waiting',
    });
    expect(account(server).logState.epoch).toBe(1);

    const rotated = await phone.ensureRecoveryKey({ passwordAccount: false, mayRotate: true });
    expect(rotated.state).toBe('rotated');
    const newCode = (rotated as { recoveryCode: string }).recoveryCode;
    expect(newCode).not.toBe(oldCode);
    expect(account(server).logState.epoch).toBe(2);

    // The tablet learns the new key from the block: no second rotation.
    expect(await tablet.ensureRecoveryKey({ passwordAccount: false, mayRotate: true })).toEqual({
      state: 'ok',
    });
    expect(await tablet.recoveryCode()).toBe(newCode);
    expect(await phone.ensureRecoveryKey({ passwordAccount: false, mayRotate: true })).toEqual({
      state: 'ok',
    });
    expect(account(server).logState.epoch).toBe(2);

    // The new kit works, the old one no longer does; no data lost.
    await expect(client(44).restoreWithRecoveryCode(oldCode)).rejects.toMatchObject({
      code: 'wrong-recovery-code',
    });
    await phone.sync(fictitiousBudget(TODAY), TODAY);
    const laptop = client(45);
    await laptop.restoreWithRecoveryCode(newCode);
    expect((await laptop.sync(null, TODAY)).state).toEqual(fictitiousBudget(TODAY));
  });

  it('email account: waits for the password, never drops the seal; with it, learns the key', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phoneStore = memorySyncStore();
    const phone = client(11, phoneStore);
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY), {
      sealWith: wrapKey,
    });
    await legacy(server, phoneStore);
    const seal = account(server).recoverySeal;

    for (const passwordAccount of [true, false]) {
      expect(await phone.ensureRecoveryKey({ passwordAccount, mayRotate: true })).toEqual({
        state: 'needs-password',
      });
    }
    expect(account(server).logState.epoch).toBe(1);
    expect(account(server).recoverySeal).toEqual(seal);

    // Password typed: the seal opens, the key is the one in force: kept, shared, no new code.
    expect(
      await phone.ensureRecoveryKey({ wrapKey, passwordAccount: true, mayRotate: true }),
    ).toEqual({ state: 'ok' });
    expect(await phone.recoveryCode()).toBe(recoveryCode);
    expect(account(server).logState.epoch).toBe(1);
    expect(account(server).recoveryShare).not.toBeNull();
  });

  it('a recovery change never runs without the password on an account with a seal', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY), { sealWith: wrapKey });
    await expect(phone.changeRecovery()).rejects.toMatchObject({ code: 'needs-password' });
    expect(account(server).logState.epoch).toBe(1);
    expect(await client(22).joinWithPassword(wrapKey)).toBe('joined');
  });
});

describe('revocation replaces the recovery key', () => {
  async function threeDevices() {
    const ctx = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = ctx.client(11);
    const { recoveryCode: oldCode } = await phone.createAccount(fictitiousBudget(TODAY), {
      sealWith: wrapKey,
    });
    const tablet = ctx.client(22);
    await tablet.joinWithPassword(wrapKey);
    const thiefStore = memorySyncStore();
    const thief = ctx.client(33, thiefStore);
    await thief.joinWithPassword(wrapKey);
    const thiefDevice = (await thiefStore.loadDevice())!;
    return { ...ctx, wrapKey, phone, tablet, thief, thiefDevice, oldCode };
  }

  it('without the password: never blocked; the stale seal is deleted, then repaired', async () => {
    const { server, client, wrapKey, phone, tablet, thiefDevice, oldCode } = await threeDevices();
    const id = bytesToHex(thiefDevice.record.deviceId);
    const { recoveryCode } = await phone.revokeDevice(id);
    const after = account(server).logState;
    expect(after.devices[id].active).toBe(false);
    expect(after).toMatchObject({ epoch: 2, rotationPending: false });
    expect(recoveryCode).not.toBe(oldCode);
    expect(after.recovery.signPublic).toEqual(
      deriveRecoveryKeys(decodeRecoveryCode(recoveryCode)).signPublic,
    );
    expect(account(server).recoverySeal).toBeNull();
    expect(parseRecoveryShare(account(server).recoveryShare!).epoch).toBe(2);
    expect(await client(66).joinWithPassword(wrapKey)).toBe('no-seal');

    // Next time the password is typed (tablet): the seal is put back on the new key, same code.
    expect(
      await tablet.ensureRecoveryKey({ wrapKey, passwordAccount: true, mayRotate: true }),
    ).toEqual({ state: 'ok' });
    expect(account(server).logState.epoch).toBe(2);
    const laptop = client(67);
    expect(await laptop.joinWithPassword(wrapKey)).toBe('joined');
    expect(await laptop.recoveryCode()).toBe(recoveryCode);
  });

  it('a seal prepared before a revocation is refused (409) and redone on the new key', async () => {
    const { server, client, wrapKey, phone, thiefDevice } = await threeDevices();
    const next = await keys('Nouveau-2027');
    let revokeFirst = true;
    const racing: SyncTransport = async request => {
      if (request.path === '/v0/recovery-seal' && revokeFirst) {
        revokeFirst = false;
        await phone.revokeDevice(bytesToHex(thiefDevice.record.deviceId), { sealWith: wrapKey });
      }
      return roundTrip(await server.handle(roundTrip(request), { userId: 'alice' }));
    };
    const tabletStore = memorySyncStore();
    const tabletClient = createSyncClient({
      transport: racing,
      store: tabletStore,
      serverId: SERVER_ID,
      random: seededRandom(70),
      now: () => Date.UTC(2026, 11, 15, 9),
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
    await tabletClient.joinWithPassword(wrapKey);
    revokeFirst = true;
    expect(await tabletClient.resealRecovery(wrapKey, next.wrapKey)).toBeNull();
    expect(account(server).logState.epoch).toBe(2);
    // The seal holds the key in force (the one replaced by the revocation).
    const laptop = client(71);
    expect(await laptop.joinWithPassword(next.wrapKey)).toBe('joined');
    expect(await laptop.recoveryCode()).toBe(await phone.recoveryCode());
  });

  it('the removed device, with the old key, can neither come back nor open anything new', async () => {
    const { server, client, transport, wrapKey, phone, tablet, thiefDevice, oldCode } =
      await threeDevices();
    const oldKey = thiefDevice.recoveryKey!;
    expect(encodeRecoveryCode(oldKey)).toBe(oldCode);
    const id = bytesToHex(thiefDevice.record.deviceId);

    const { recoveryCode: newCode } = await phone.revokeDevice(id, { sealWith: wrapKey });
    expect(newCode).not.toBe(oldCode);
    const after = account(server).logState;
    expect(after).toMatchObject({ epoch: 2, rotationPending: false });
    expect(after.devices[id].active).toBe(false);
    expect(after.recovery.signPublic).toEqual(
      deriveRecoveryKeys(decodeRecoveryCode(newCode)).signPublic,
    );

    // 1. It cannot add itself again with the old key: the client refuses, and so does the server
    //    for a statement signed by hand with the old key.
    await expect(client(44).restoreWithRecoveryCode(oldCode)).rejects.toMatchObject({
      code: 'wrong-recovery-code',
    });
    const log = account(server).log;
    const fresh = createDevice({
      deviceId: seededRandom(5)(16),
      signSeed: seededRandom(6)(48),
      kemSeed: seededRandom(7)(48),
    });
    const forged = signStatement(
      {
        ...nextPosition(replayDeviceLog(log)),
        createdAt: 1,
        signer: { kind: 'recovery' },
        body: { kind: 'recovery-add-device', device: fresh.record },
      },
      deriveRecoveryKeys(oldKey).signSecret,
      seededRandom(8)(32),
    );
    const head = replayDeviceLog(log).head;
    const refused = await transport({
      method: 'POST',
      path: '/v0/recovery',
      body: {
        statements: [encodeBinary(forged)],
        expectedHead: { seq: head.seq, hash: bytesToHex(head.hash) },
      },
    });
    expect(refused.status).toBe(400);
    expect(account(server).log).toHaveLength(log.length);

    // 2. It opens nothing new: not the recovery wrap of epoch 2, not the shared block of epoch 2.
    const accountId = thiefDevice.accountId;
    const recoveryWrap2 = account(server).wraps.find(w => {
      const h = parseKeyWrap(w).header;
      return h.epoch === 2 && h.recipientKind === RecipientKind.Recovery;
    })!;
    const phoneId = Object.keys(after.devices).find(d => after.devices[d].addedBy === 'genesis')!;
    expect(() =>
      unwrapDataKey(recoveryWrap2, {
        accountId,
        epoch: 2,
        recipientKind: RecipientKind.Recovery,
        recipientId: ZERO_ID,
        senderSignPublic: after.devices[phoneId].record.signPublic,
        commitment: after.epochs[2].commitment,
        recipientKemSecret: deriveRecoveryKeys(oldKey).kemSecret,
      }),
    ).toThrow(SyncCryptoError);
    const share = account(server).recoveryShare!;
    expect(parseRecoveryShare(share).epoch).toBe(2);
    expect(thiefDevice.dataKeys[2]).toBeUndefined();
    expect(() => openRecoveryShare(share, { accountId, dataKey: thiefDevice.dataKeys[1] })).toThrow(
      SyncCryptoError,
    );
    // The password seal was redone in the same append: it holds the new key.
    const laptop = client(55);
    expect(await laptop.joinWithPassword(wrapKey)).toBe('joined');
    expect(await laptop.recoveryCode()).toBe(newCode);

    // 3. The remaining device learns the new key; the new kit works.
    await tablet.ensureRecoveryKey({ passwordAccount: true, mayRotate: false });
    expect(await tablet.recoveryCode()).toBe(newCode);
    expect(await phone.recoveryCode()).toBe(newCode);
  });

  it('a Google-only account (no seal) needs no password', async () => {
    const { server, client } = setup();
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY));
    const tabletStore = memorySyncStore();
    const tablet = client(22, tabletStore);
    await approve(phone, tablet);
    const id = bytesToHex((await tabletStore.loadDevice())!.record.deviceId);
    const { recoveryCode } = await phone.revokeDevice(id);
    expect(account(server).recoverySeal).toBeNull();
    expect(await phone.recoveryCode()).toBe(recoveryCode);
  });
});

describe('blocks the server could replay or hand out', () => {
  it('a valid shared block holding a key that is not in force is ignored (F5)', async () => {
    const { server, client } = setup();
    const phoneStore = memorySyncStore();
    const phone = client(11, phoneStore);
    await phone.createAccount(fictitiousBudget(TODAY));
    const laptop = client(22);
    await approve(phone, laptop);
    const { accountId, dataKeys } = (await phoneStore.loadDevice())!;
    // Well formed, opens with the epoch's data key, but holds another key than the log's.
    account(server).recoveryShare = sealRecoveryShare({
      accountId,
      epoch: 1,
      dataKey: dataKeys[1],
      recoveryKey: seededRandom(99)(32),
      nonce: seededRandom(98)(12),
    });
    expect(await laptop.ensureRecoveryKey({ passwordAccount: false, mayRotate: false })).toEqual({
      state: 'waiting',
    });
    expect(await laptop.recoveryCode()).toBeNull();
    expect(account(server).logState.epoch).toBe(1);
  });

  it('a Google session exempted from the TOTP gets no password seal (M2)', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    await client(11).createAccount(fictitiousBudget(TODAY), { sealWith: wrapKey });
    const google: SyncTransport = async request =>
      roundTrip(await server.handle(roundTrip(request), { userId: 'alice', withholdSeal: true }));
    const status = await google({ method: 'GET', path: '/v0/accounts/mine' });
    expect(status.body).toMatchObject({ recoverySeal: null, sealWithheld: true });
    const viaGoogle = createSyncClient({
      transport: google,
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random: seededRandom(30),
      now: () => Date.UTC(2026, 11, 15, 9),
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
    expect(await viaGoogle.joinWithPassword(wrapKey)).toBe('no-seal');
    expect(account(server).recoverySeal).not.toBeNull();
  });
});
