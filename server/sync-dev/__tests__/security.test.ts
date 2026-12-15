/**
 * Security round of the sync (docs/SECURITE.md): recovery key sealed by the password, new recovery code,
 * device revocation with key rotation, leaving the account, device requests with a 6-digit code.
 * Production rules (one account per user). Fictitious data only.
 * @jest-environment node
 */
import { utf8 } from '@/features/sync/domain/crypto/bytes';
import { decodeDeviceRecord, encodeDeviceRecord } from '@/features/sync/domain/crypto/deviceKeys';
import { openVersion, parseVersion } from '@/features/sync/domain/crypto/envelope';
import { SyncCryptoError } from '@/features/sync/domain/crypto/errors';
import { parseKeyWrap, RecipientKind } from '@/features/sync/domain/crypto/keyWrap';
import { derivePasswordKeys } from '@/features/sync/domain/crypto/passwordKeys';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore, type SyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import type { BudgetState } from '@/types/domain';
import { fictitiousBudget, fictitiousTx, FICTITIOUS_MARKER } from '../fictitiousBudget';
import { createSyncHandler } from '../../sync-core/handler';
import { memoryRepository } from '../../sync-core/memoryRepository';
import { createDevSyncServer, storeContains, type DevSyncServer } from '../handler';

const TODAY = '2026-12-14';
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

const as =
  (server: DevSyncServer, userId: string): SyncTransport =>
  async request =>
    roundTrip(await server.handle(roundTrip(request), { userId }));

function setup() {
  let clock = Date.UTC(2026, 11, 14, 9);
  const now = () => clock;
  const server = createDevSyncServer({
    serverId: SERVER_ID,
    random: seededRandom(1),
    now,
    requireUser: true,
  });
  const client = (seed: number, userId = 'alice', store: SyncStore = memorySyncStore()) =>
    createSyncClient({
      transport: as(server, userId),
      store,
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  return { server, client, advance: (ms: number) => (clock += ms) };
}

const withTx = (state: BudgetState, id: string, name: string, amount: number) => ({
  ...state,
  txs: [...state.txs, fictitiousTx(id, name, amount, TODAY)],
});

const keys = (password: string) => derivePasswordKeys('alice@moni.test', password, FAST);
const account = (server: DevSyncServer) => [...server.store.accounts.values()][0];

/** A device linked before 15/12/2026: it never kept the recovery key, and no block shares it. */
async function forgetRecoveryKey(server: DevSyncServer, store: SyncStore) {
  const { recoveryKey: _dropped, ...device } = (await store.loadDevice())!;
  await store.saveDevice(device);
  account(server).recoveryShare = null;
}

describe('recovery key sealed by the password', () => {
  it('lets a new device of the same user join with the password only', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget, { sealWith: wrapKey });
    await phone.sync(withTx(budget, 'p-1', 'Pain', 250), TODAY);

    const newPhone = client(22);
    expect(await newPhone.joinWithPassword(wrapKey)).toBe('joined');
    const restored = await newPhone.sync(null, TODAY);
    expect(restored.state.txs.map(t => t.id)).toEqual(['f-courses', 'p-1']);
    expect(account(server).recoverySeal).toHaveLength(84);
    expect(storeContains(server.store, utf8(FICTITIOUS_MARKER))).toBe(false);
    const devices = await newPhone.devices();
    expect(devices.map(d => [d.addedBy, d.thisDevice])).toEqual([
      ['genesis', false],
      ['recovery', true],
    ]);
  });

  it('refuses another password, another user and an account without seal', async () => {
    const { client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY), { sealWith: wrapKey });
    expect(await client(22).joinWithPassword((await keys('Autre-2026')).wrapKey)).toBe(
      'stale-seal',
    );
    expect(await client(23, 'bob').joinWithPassword(wrapKey)).toBe('no-account');
    await client(24, 'carol').createAccount(fictitiousBudget(TODAY));
    expect(await client(25, 'carol').joinWithPassword(wrapKey)).toBe('no-seal');
  });

  it('is sealed again after a password change, with the same recovery code', async () => {
    const { client } = setup();
    const before = await keys('Fictif-2026');
    const after = await keys('Fictif-2027');
    const phone = client(11);
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY), {
      sealWith: before.wrapKey,
    });
    expect(await phone.resealRecovery(before.wrapKey, after.wrapKey)).toBeNull();
    expect(await phone.recoverySealState(before.wrapKey)).toBe('stale');
    expect(await client(22).joinWithPassword(after.wrapKey)).toBe('joined');
    // The recovery code did not change.
    await client(33).restoreWithRecoveryCode(recoveryCode);
  });

  it('after a forgotten password, a linked device seals the SAME recovery key again', async () => {
    const { server, client } = setup();
    const old = await keys('Fictif-2026');
    const fresh = await keys('Oublie-2027');
    const phone = client(11);
    const budget = fictitiousBudget(TODAY);
    const { recoveryCode } = await phone.createAccount(budget, { sealWith: old.wrapKey });

    // The password was reset: the seal no longer opens.
    const laptop = client(22);
    expect(await laptop.joinWithPassword(fresh.wrapKey)).toBe('stale-seal');

    // The phone keeps the recovery key (§ 17): no new code, no rotation, only a new seal.
    expect(await phone.ensureRecoverySeal(fresh.wrapKey)).toBeNull();
    expect(account(server).logState.epoch).toBe(1);
    expect(await laptop.joinWithPassword(fresh.wrapKey)).toBe('joined');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
    await client(45).restoreWithRecoveryCode(recoveryCode);
  });

  it('after a forgotten password, a device that does not know the key replaces it once', async () => {
    const { server, client } = setup();
    const old = await keys('Fictif-2026');
    const fresh = await keys('Oublie-2027');
    const phoneStore = memorySyncStore();
    const phone = client(11, 'alice', phoneStore);
    const budget = fictitiousBudget(TODAY);
    const { recoveryCode } = await phone.createAccount(budget, { sealWith: old.wrapKey });
    await forgetRecoveryKey(server, phoneStore);

    const renewed = await phone.ensureRecoverySeal(fresh.wrapKey);
    expect(renewed?.recoveryCode).toMatch(/^([0-9A-Z]{4}-){13}[0-9A-Z]{4}$/);
    expect(renewed?.recoveryCode).not.toBe(recoveryCode);
    expect(await phone.ensureRecoverySeal(fresh.wrapKey)).toBeNull();
    expect(account(server).logState.epoch).toBe(2);

    // The phone writes the budget with the new key; the laptop joins with the new password.
    await phone.sync(budget, TODAY);
    expect(parseVersion(account(server).versions.get(2)!).header.epoch).toBe(2);
    const laptop = client(22);
    expect(await laptop.joinWithPassword(fresh.wrapKey)).toBe('joined');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);

    // The old code opens nothing any more; the new one does.
    await expect(client(44).restoreWithRecoveryCode(recoveryCode)).rejects.toMatchObject({
      code: 'wrong-recovery-code',
    });
    await client(45).restoreWithRecoveryCode(renewed!.recoveryCode);
    expect((await client(45).status()).linked).toBe(false);
  });

  it('seals the recovery code typed on a new device (older account)', async () => {
    const { client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY));
    await client(22).restoreWithRecoveryCode(recoveryCode, { sealWith: wrapKey });
    expect(await client(33).joinWithPassword(wrapKey)).toBe('joined');
  });

  it('migrates a linked device of an older account: a new code, then the seal', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phoneStore = memorySyncStore();
    const phone = client(11, 'alice', phoneStore);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    await forgetRecoveryKey(server, phoneStore);
    expect(await phone.recoverySealState(wrapKey)).toBe('missing');
    const renewed = await phone.ensureRecoverySeal(wrapKey);
    expect(renewed).not.toBeNull();
    await phone.sync(budget, TODAY);
    const laptop = client(22);
    expect(await laptop.joinWithPassword(wrapKey)).toBe('joined');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });
});

describe('recovery code while a rotation is pending', () => {
  it('the last device left: the recovery code joins, completes the rotation and seals the code', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    const budget = fictitiousBudget(TODAY);
    const { recoveryCode } = await phone.createAccount(budget);
    await phone.leave();
    expect(account(server).logState.rotationPending).toBe(true);

    const laptop = client(22);
    await laptop.restoreWithRecoveryCode(recoveryCode, { sealWith: wrapKey });
    expect(account(server).logState).toMatchObject({ epoch: 2, rotationPending: false });
    // The seal opens with the password and holds the same recovery key.
    expect(await laptop.recoverySealState(wrapKey)).toBe('ok');
    expect(await client(33).joinWithPassword(wrapKey)).toBe('joined');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('a seal refused by the server never fails a join that succeeded', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const { recoveryCode } = await client(11).createAccount(fictitiousBudget(TODAY));
    const refusing: SyncTransport = async request =>
      request.path.endsWith('/recovery-seal')
        ? { status: 500, body: { error: 'bad-request', detail: 'down' } }
        : roundTrip(await server.handle(roundTrip(request), { userId: 'alice' }));
    const laptop = createSyncClient({
      transport: refusing,
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random: seededRandom(22),
      now: () => Date.UTC(2026, 11, 14, 9),
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
    await expect(
      laptop.restoreWithRecoveryCode(recoveryCode, { sealWith: wrapKey }),
    ).resolves.toBeTruthy();
    expect((await laptop.status()).linked).toBe(true);
  });
});

describe('device revocation', () => {
  it('removes a device: it loses its sessions and cannot read the versions written after', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    const tabletStore = memorySyncStore();
    const tablet = client(22, 'alice', tabletStore);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget, { sealWith: wrapKey });
    await tablet.joinWithPassword(wrapKey);
    await tablet.sync(null, TODAY);
    const tabletId = (await tablet.status()) as { deviceId: string };
    const tabletKeys = (await tabletStore.loadDevice())!;

    await phone.revokeDevice(tabletId.deviceId, { sealWith: wrapKey });
    const written = await phone.sync(withTx(budget, 'p-secret', 'Après retrait', 990), TODAY);
    expect(written).toMatchObject({ uploaded: true });
    const state = account(server).logState;
    expect(state.epoch).toBe(2);
    expect(state.devices[tabletId.deviceId].active).toBe(false);

    // The tablet is refused at once.
    await expect(tablet.sync(null, TODAY)).rejects.toMatchObject({ code: 'revoked' });
    // Even with the bytes of the new version, its old data key opens nothing.
    const head = account(server).versions.get(written.version)!;
    expect(parseVersion(head).header.epoch).toBe(2);
    expect(tabletKeys.dataKeys[2]).toBeUndefined();
    const phoneId = Object.keys(state.devices).find(id => state.devices[id].addedBy === 'genesis')!;
    expect(() =>
      openVersion(head, {
        accountId: tabletKeys.accountId,
        dataKey: tabletKeys.dataKeys[1],
        authorSignPublic: state.devices[phoneId].record.signPublic,
      }),
    ).toThrow(SyncCryptoError);
    // The key of epoch 2 went to the phone and to the recovery key, never to the tablet.
    const epoch2 = account(server)
      .wraps.map(w => parseKeyWrap(w).header)
      .filter(h => h.epoch === 2);
    expect(epoch2.map(h => [h.recipientKind, Buffer.from(h.recipientId).toString('hex')])).toEqual([
      [RecipientKind.Device, phoneId],
      [RecipientKind.Recovery, '00'.repeat(16)],
    ]);

    const devices = await phone.devices();
    expect(devices.find(d => d.deviceId === tabletId.deviceId)).toMatchObject({
      active: false,
      addedBy: 'recovery',
    });
  });

  it('refuses to revoke this device or an unknown one', async () => {
    const { client } = setup();
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY));
    const own = (await phone.status()) as { deviceId: string };
    await expect(phone.revokeDevice(own.deviceId)).rejects.toMatchObject({ code: 'invalid-data' });
    await expect(phone.revokeDevice('ab'.repeat(16))).rejects.toMatchObject({ code: 'not-added' });
  });

  it('lets a device leave; the next device that syncs completes the rotation', async () => {
    const { server, client } = setup();
    const { wrapKey } = await keys('Fictif-2026');
    const phone = client(11);
    const tablet = client(22);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget, { sealWith: wrapKey });
    await tablet.joinWithPassword(wrapKey);
    await tablet.leave();
    expect(account(server).logState.rotationPending).toBe(true);
    const synced = await phone.sync(withTx(budget, 'p-2', 'Deux', 200), TODAY);
    expect(synced.uploaded).toBe(true);
    expect(account(server).logState).toMatchObject({ epoch: 2, rotationPending: false });

    // The last device leaves too: a new device joins with the password and completes the rotation.
    await phone.leave();
    const laptop = client(33);
    expect(await laptop.joinWithPassword(wrapKey)).toBe('joined');
    const restored = await laptop.sync(null, TODAY);
    expect(restored.state.txs.map(t => t.id)).toContain('p-2');
    expect(account(server).logState.epoch).toBe(3);
  });
});

describe('device requests (6-digit code)', () => {
  async function linkedPhone(client: ReturnType<typeof setup>['client']) {
    const phone = client(11);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    return { phone, budget };
  }

  it('adds a device after the same code was shown on both screens', async () => {
    const { client } = setup();
    const { phone, budget } = await linkedPhone(client);
    const laptop = client(22);
    await laptop.requestDevice();
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'waiting' });

    const [seen] = await phone.deviceRequests();
    expect(seen.code).toBeNull();
    await expect(phone.approveDeviceRequest(seen.id)).rejects.toMatchObject({ code: 'not-ready' });
    const onLaptop = await laptop.checkDeviceRequest();
    expect(onLaptop.state).toBe('confirm');
    const [ready] = await phone.deviceRequests();
    expect(ready.code).toMatch(/^\d{6}$/);
    expect(onLaptop).toEqual({ state: 'confirm', code: ready.code });

    await phone.approveDeviceRequest(ready.id);
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'paired' });
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
    expect(await phone.deviceRequests()).toEqual([]);
    const devices = await laptop.devices();
    expect(devices.find(d => d.thisDevice)?.addedBy).toBe('device');
  });

  it('shows different codes when the server swaps the new device for its own', async () => {
    const { server, client } = setup();
    const { phone } = await linkedPhone(client);
    const laptop = client(22);
    await laptop.requestDevice();
    // The server replaces the laptop's record with a device of its own before the phone sees it.
    const intruder = client(99);
    await intruder.requestDevice();
    const requests = [...server.store.deviceRequests.values()];
    const [real, fake] = requests;
    server.store.deviceRequests.set(real.id, {
      ...real,
      record: fake.record,
      deviceId: fake.deviceId,
    });
    server.store.deviceRequests.delete(fake.id);

    const [seen] = await phone.deviceRequests();
    expect(decodeDeviceRecord(server.store.deviceRequests.get(seen.id)!.record).deviceId).toEqual(
      decodeDeviceRecord(fake.record).deviceId,
    );
    const onLaptop = await laptop.checkDeviceRequest();
    const [ready] = await phone.deviceRequests();
    // The laptop reveals a nonce matching its commitment, so the phone computes a code over the
    // intruder's record: the user sees two different codes and refuses.
    expect(onLaptop.state).toBe('confirm');
    expect(ready.code).not.toBeNull();
    expect((onLaptop as { code: string }).code).not.toBe(ready.code);
    expect(encodeDeviceRecord(decodeDeviceRecord(fake.record))).toHaveLength(147);
  });

  it('keeps the first answer: a nonce changed afterwards by the server does not change the code', async () => {
    const { server, client } = setup();
    const { phone } = await linkedPhone(client);
    const laptop = client(22);
    await laptop.requestDevice();
    await phone.deviceRequests();
    const first = await laptop.checkDeviceRequest();
    const [request] = [...server.store.deviceRequests.values()];
    server.store.deviceRequests.set(request.id, {
      ...request,
      approver: { ...request.approver!, nonce: new Uint8Array(32).fill(9) },
    });
    expect(await laptop.checkDeviceRequest()).toEqual(first);
  });

  it('can be declined, and refuses a nonce that does not match the commitment', async () => {
    const { server, client } = setup();
    const { phone } = await linkedPhone(client);
    const laptop = client(22);
    await laptop.requestDevice();
    const [seen] = await phone.deviceRequests();
    const id = seen.id;
    const reveal = await server.handle(
      {
        method: 'POST',
        path: `/v0/device-requests/${id}/reveal`,
        body: { nonce: Buffer.alloc(32, 1).toString('base64') },
      },
      { userId: 'alice' },
    );
    expect(reveal.status).toBe(400);
    await phone.declineDeviceRequest(id);
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'declined' });
    // Another user cannot see the request.
    const asBob = await server.handle(
      { method: 'GET', path: `/v0/device-requests/${id}` },
      { userId: 'bob' },
    );
    expect(asBob.status).toBe(404);
  });

  async function approved(client: ReturnType<typeof setup>['client']) {
    const { phone, budget } = await linkedPhone(client);
    const laptop = client(22);
    await laptop.requestDevice();
    await phone.deviceRequests();
    await laptop.checkDeviceRequest();
    const [ready] = await phone.deviceRequests();
    return { phone, budget, laptop, ready };
  }

  it('keeps the keys of a device approved just before its request expired', async () => {
    const { client, advance } = setup();
    const { phone, budget, laptop, ready } = await approved(client);
    await phone.approveDeviceRequest(ready.id);
    advance(11 * 60 * 1000);
    // The request is gone (404), but the signed log says the laptop was added by the phone.
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'paired' });
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('forgets an expired request that was never approved', async () => {
    const { client, advance } = setup();
    const { laptop } = await approved(client);
    advance(11 * 60 * 1000);
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'declined' });
    expect((await laptop.status()).linked).toBe(false);
  });

  it('a cancelled request is closed on the server: no device can approve it any more', async () => {
    const { client } = setup();
    const { phone, laptop, ready } = await approved(client);
    expect(await laptop.cancelDeviceRequest()).toBe('cancelled');
    expect(await phone.deviceRequests()).toEqual([]);
    await expect(phone.approveDeviceRequest(ready.id)).rejects.toMatchObject({ status: 404 });
    expect((await phone.devices()).filter(d => d.active)).toHaveLength(1);
  });

  it('cancelled after the approval: the device keeps its keys instead of staying a ghost', async () => {
    const { client } = setup();
    const { phone, budget, laptop, ready } = await approved(client);
    await phone.approveDeviceRequest(ready.id);
    expect(await laptop.cancelDeviceRequest()).toBe('paired');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('two answers at the same moment: only one is written (compare-and-set)', async () => {
    const { server, client } = setup();
    await approved(client);
    const [request] = [...server.store.deviceRequests.values()];
    expect(request.requesterNonce).not.toBeNull();
    const repo = memoryRepository();
    repo.store.deviceRequests.set(request.id, request);
    const stale = { ...request, requesterNonce: null };
    expect(await repo.updateDeviceRequest({ ...request, status: 'declined' }, stale)).toBe(false);
    expect(repo.store.deviceRequests.get(request.id)?.status).toBe('pending');
    expect(await repo.updateDeviceRequest({ ...request, status: 'declined' }, request)).toBe(true);

    // Through the server: two cancels race, the request is closed once, the loser gets a conflict.
    const cancel = () =>
      server.handle(
        { method: 'POST', path: `/v0/device-requests/${request.id}/cancel`, body: {} },
        { userId: 'alice' },
      );
    const answers = await Promise.all([cancel(), cancel()]);
    expect(answers.map(a => a.status).sort()).toEqual([200, 409]);
  });

  /** A server whose appendLog can be interrupted, to run another request right in the middle. */
  function instrumented() {
    const time = { now: Date.UTC(2026, 11, 14, 9) };
    const clock = () => time.now;
    const repository = memoryRepository();
    const hooks: {
      beforeAppend?: () => Promise<void>;
      failAppend?: boolean;
      /** The append is committed, then the answer is lost (connection cut). */
      failAfterCommit?: boolean;
    } = {};
    const appendLog = repository.appendLog.bind(repository);
    repository.appendLog = async (...args) => {
      await hooks.beforeAppend?.();
      if (hooks.failAppend) throw new Error('database down');
      const written = await appendLog(...args);
      if (hooks.failAfterCommit) throw new Error('connection lost after commit');
      return written;
    };
    const handler = createSyncHandler({
      serverId: SERVER_ID,
      repository,
      random: seededRandom(1),
      now: clock,
      requireUser: true,
    });
    const client = (seed: number) =>
      createSyncClient({
        transport: async request =>
          roundTrip(await handler.handle(roundTrip(request), { userId: 'alice' })),
        store: memorySyncStore(),
        serverId: SERVER_ID,
        random: seededRandom(seed),
        now: clock,
        acknowledge: DRAFT_PROTOCOL_ACK,
      });
    return { repository, handler, hooks, client, time };
  }

  it('a cancel arriving during the approval is refused: the device joins, no ghost', async () => {
    const { repository, handler, hooks, client } = instrumented();
    const phone = client(11);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    const laptop = client(22);
    await laptop.requestDevice();
    await phone.deviceRequests();
    await laptop.checkDeviceRequest();
    const [ready] = await phone.deviceRequests();

    const during: { status?: string; cancel?: number } = {};
    hooks.beforeAppend = async () => {
      hooks.beforeAppend = undefined;
      during.status = repository.store.deviceRequests.get(ready.id)?.status;
      const answer = await handler.handle(
        { method: 'POST', path: `/v0/device-requests/${ready.id}/cancel`, body: {} },
        { userId: 'alice' },
      );
      during.cancel = answer.status;
    };
    await phone.approveDeviceRequest(ready.id);
    expect(during).toEqual({ status: 'approving', cancel: 409 });
    expect(repository.store.deviceRequests.get(ready.id)?.status).toBe('approved');
    // The new device's own cancel is refused too: it joins instead of forgetting its keys.
    expect(await laptop.cancelDeviceRequest()).toBe('paired');
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('a failed append puts the request back to pending: it can still be cancelled', async () => {
    const { repository, hooks, client } = instrumented();
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY));
    const laptop = client(22);
    await laptop.requestDevice();
    await phone.deviceRequests();
    await laptop.checkDeviceRequest();
    const [ready] = await phone.deviceRequests();
    hooks.failAppend = true;
    await expect(phone.approveDeviceRequest(ready.id)).rejects.toBeTruthy();
    expect(repository.store.deviceRequests.get(ready.id)?.status).toBe('pending');
    hooks.failAppend = false;
    expect(await laptop.cancelDeviceRequest()).toBe('cancelled');
    expect(repository.store.deviceRequests.get(ready.id)?.status).toBe('declined');
    expect((await phone.devices()).filter(d => d.active)).toHaveLength(1);
  });

  /** Phone in the account, laptop's request answered and revealed: ready to approve. */
  async function readyToApprove(setupResult: ReturnType<typeof instrumented>) {
    const phone = setupResult.client(11);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    const laptop = setupResult.client(22);
    await laptop.requestDevice();
    await phone.deviceRequests();
    await laptop.checkDeviceRequest();
    const [ready] = await phone.deviceRequests();
    return { phone, laptop, ready, budget };
  }

  it('an append committed but answered with an error: the request is approved, not put back', async () => {
    const server = instrumented();
    const { phone, laptop, ready, budget } = await readyToApprove(server);
    server.hooks.failAfterCommit = true;
    await phone.approveDeviceRequest(ready.id); // the log says it was written: success
    server.hooks.failAfterCommit = false;
    expect(server.repository.store.deviceRequests.get(ready.id)?.status).toBe('approved');
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'paired' });
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('a reservation left by a stopped approval lapses after a minute: cancellable again', async () => {
    const server = instrumented();
    const { phone, laptop, ready } = await readyToApprove(server);
    const stored = server.repository.store.deviceRequests.get(ready.id)!;
    // The approving call stopped right after its reservation.
    server.repository.store.deviceRequests.set(ready.id, {
      ...stored,
      status: 'approving',
      reservedAt: server.time.now,
    });
    const cancel = () =>
      server.handler.handle(
        { method: 'POST', path: `/v0/device-requests/${ready.id}/cancel`, body: {} },
        { userId: 'alice' },
      );
    expect((await cancel()).status).toBe(409);
    expect(await phone.deviceRequests()).toEqual([]);
    server.time.now += 61_000;
    // Listed again for the devices of the account, then cancelled by the new device.
    expect((await phone.deviceRequests()).map(r => r.id)).toEqual([ready.id]);
    expect(await laptop.cancelDeviceRequest()).toBe('cancelled');
    expect(server.repository.store.deviceRequests.get(ready.id)?.status).toBe('declined');
  });

  it('a lapsed reservation can be approved again by the device of the code', async () => {
    const server = instrumented();
    const { phone, laptop, ready, budget } = await readyToApprove(server);
    const stored = server.repository.store.deviceRequests.get(ready.id)!;
    server.repository.store.deviceRequests.set(ready.id, {
      ...stored,
      status: 'approving',
      reservedAt: server.time.now - 61_000,
    });
    await phone.approveDeviceRequest(ready.id);
    expect(server.repository.store.deviceRequests.get(ready.id)).toMatchObject({
      status: 'approved',
      reservedAt: null,
    });
    expect(await laptop.checkDeviceRequest()).toEqual({ state: 'paired' });
    expect((await laptop.sync(null, TODAY)).state).toEqual(budget);
  });

  it('expires after 10 minutes and limits open requests', async () => {
    const { client, advance } = setup();
    await linkedPhone(client);
    for (let i = 0; i < 3; i++) await client(30 + i).requestDevice();
    await expect(client(40).requestDevice()).rejects.toMatchObject({ status: 409 });
    advance(11 * 60 * 1000);
    await client(41).requestDevice();
  });
});
