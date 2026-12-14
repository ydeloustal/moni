/**
 * End-to-end test of the sync prototype: two simulated devices, the development server, fictitious data.
 * @jest-environment node
 */
import { utf8 } from '@/features/sync/domain/crypto/bytes';
import {
  DeviceLogError,
  nextPosition,
  replayDeviceLog,
  signStatement,
} from '@/features/sync/domain/crypto/deviceLog';
import { parseVersion } from '@/features/sync/domain/crypto/envelope';
import { SyncCryptoError } from '@/features/sync/domain/crypto/errors';
import { decodeRecoveryCode } from '@/features/sync/domain/crypto/recoveryCode';
import {
  createSyncClient,
  DRAFT_PROTOCOL_ACK,
  type SyncClient,
} from '@/features/sync/services/syncClient';
import { memorySyncStore, type SyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import type { BudgetState } from '@/types/domain';
import { fictitiousBudget, fictitiousTx, FICTITIOUS_MARKER } from '../fictitiousBudget';
import { createDevSyncServer, storeContains } from '../handler';
import { memoryTransport } from '../memoryTransport';

const TODAY = '2026-12-10';
const SERVER_ID = 'moni-sync-dev';

/** Deterministic random bytes: tests only. */
function seededRandom(seed: number) {
  let x = seed;
  return (length: number) =>
    Uint8Array.from({ length }, () => {
      x = (x * 1103515245 + 12345) >>> 0;
      return (x >>> 16) & 0xff;
    });
}

function setup() {
  let clock = Date.UTC(2026, 11, 10, 9);
  const now = () => clock;
  const server = createDevSyncServer({ serverId: SERVER_ID, random: seededRandom(1), now });
  const client = (seed: number, transport: SyncTransport = memoryTransport(server)) =>
    createSyncClient({
      transport,
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  return { server, client, advance: (ms: number) => (clock += ms) };
}

function setupWithStores() {
  const base = setup();
  const client = (seed: number, transport?: SyncTransport, store: SyncStore = memorySyncStore()) =>
    createSyncClient({
      transport: transport ?? memoryTransport(base.server),
      store,
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now: () => Date.UTC(2026, 11, 10, 9),
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  return { ...base, client, store: memorySyncStore };
}

async function pair(first: SyncClient, second: SyncClient) {
  const offer = await second.createPairingOffer();
  expect(await second.completePairing()).toBe('waiting');
  await first.approvePairing(offer);
  expect(await second.completePairing()).toBe('paired');
}

const withTx = (state: BudgetState, id: string, name: string, amount: number) => ({
  ...state,
  txs: [...state.txs, fictitiousTx(id, name, amount, TODAY)],
});

describe('Moni account, pairing and sync (local prototype)', () => {
  it('creates an account, pairs a second device and syncs both ways', async () => {
    const { server, client } = setup();
    const phone = client(11);
    const tablet = client(22);
    const budget = fictitiousBudget(TODAY);

    const created = await phone.createAccount(budget);
    expect(decodeRecoveryCode(created.recoveryCode)).toHaveLength(32);
    await pair(phone, tablet);
    expect((await tablet.status()).linked).toBe(true);

    // The new device gets the budget.
    const first = await tablet.sync(null, TODAY);
    expect(first).toMatchObject({ downloaded: true, uploaded: false, version: 1 });
    expect(first.state).toEqual(budget);

    // It adds an operation; the first device receives it.
    const tabletState = withTx(first.state, 't-cine', 'Cinéma', 1800);
    expect(await tablet.sync(tabletState, TODAY)).toMatchObject({ uploaded: true, version: 2 });
    const back = await phone.sync(budget, TODAY);
    expect(back).toMatchObject({ downloaded: true, uploaded: false, version: 2 });
    expect(back.state.txs.map(t => t.id)).toEqual(['f-courses', 't-cine']);

    // Nothing new: nothing moves.
    expect(await phone.sync(back.state, TODAY)).toMatchObject({
      downloaded: false,
      uploaded: false,
    });

    // The server never saw the budget in clear.
    expect(storeContains(server.store, utf8(FICTITIOUS_MARKER))).toBe(false);
    expect(storeContains(server.store, utf8('Cinéma'))).toBe(false);
    expect([...server.store.accounts.values()][0].logState.epoch).toBe(1);
  });

  it('merges concurrent edits and makes both devices converge', async () => {
    const { client } = setup();
    const phone = client(11);
    const tablet = client(22);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    await pair(phone, tablet);
    const start = (await tablet.sync(null, TODAY)).state;

    // Offline, each device changes something different, and both change the rent.
    const phoneEdit = {
      ...withTx(budget, 'p-resto', 'Restaurant', 4200),
      rules: budget.rules.map(r => (r.id === 'f-loyer' ? { ...r, amount: 73000 } : r)),
    };
    const tabletEdit = {
      ...withTx(start, 't-livre', 'Livre', 1990),
      rules: start.rules.map(r => (r.id === 'f-loyer' ? { ...r, amount: 74000 } : r)),
    };
    const t = await tablet.sync(tabletEdit, TODAY);
    expect(t.uploaded).toBe(true);
    const p = await phone.sync(phoneEdit, TODAY);
    expect(p).toMatchObject({ downloaded: true, uploaded: true, version: 3 });
    expect(p.conflicts).toEqual([
      expect.objectContaining({ kind: 'edit-edit', area: 'rules', id: 'f-loyer', kept: 'remote' }),
    ]);
    expect(p.state.rules.find(r => r.id === 'f-loyer')?.amount).toBe(74000);
    const t2 = await tablet.sync(t.state, TODAY);
    expect(t2.state).toEqual(p.state);
    expect(p.state.txs.map(x => x.id).sort()).toEqual(['f-courses', 'p-resto', 't-livre']);
  });

  it('uploads after another device moved the head in between (retry)', async () => {
    const { server, client } = setup();
    const phone = client(11);
    const tablet = client(22);
    await phone.createAccount(fictitiousBudget(TODAY));
    await pair(phone, tablet);
    const start = (await tablet.sync(null, TODAY)).state;
    // The tablet uploads while the phone is preparing its own upload.
    let raced = false;
    const racing: SyncTransport = async request => {
      if (!raced && request.method === 'POST' && request.path === '/v0/versions') {
        raced = true;
        await tablet.sync(withTx(start, 't-race', 'Course', 100), TODAY);
      }
      return memoryTransport(server)(request);
    };
    const phoneOnRace = client(33, racing);
    // A third device just to exercise the retry path with its own keys.
    await pair(phone, phoneOnRace);
    const result = await phoneOnRace.sync(withTx(start, 'x-new', 'Nouveau', 200), TODAY);
    expect(result.uploaded).toBe(true);
    expect(result.state.txs.map(t => t.id)).toEqual(expect.arrayContaining(['t-race', 'x-new']));
  });
});

describe('what the server or an attacker cannot do', () => {
  it('refuses requests without a valid session, or signed by another key', async () => {
    const { server, client } = setup();
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY));
    const transport = memoryTransport(server);
    expect((await transport({ method: 'GET', path: '/v0/versions/head' })).status).toBe(401);
    expect((await transport({ method: 'GET', path: '/v0/log', token: 'deadbeef' })).status).toBe(
      401,
    );
    const deviceId = (await phone.status()) as { deviceId: string };
    const challenge = await transport({
      method: 'POST',
      path: '/v0/auth/challenge',
      body: { deviceId: deviceId.deviceId },
    });
    const forged = await transport({
      method: 'POST',
      path: '/v0/auth/session',
      body: {
        deviceId: deviceId.deviceId,
        challenge: (challenge.body as { challenge: string }).challenge,
        signature: Buffer.alloc(64, 1).toString('base64'),
      },
    });
    expect(forged.status).toBe(401);
  });

  it('detects an account made up by the server during pairing', async () => {
    const { server, client, store } = setupWithStores();
    const phone = client(11);
    const tablet = client(22);
    const intruderStore = store();
    const intruder = client(99, undefined, intruderStore);
    await phone.createAccount(fictitiousBudget(TODAY));
    const offer = await tablet.createPairingOffer();
    await phone.approvePairing(offer);

    // The server learnt the tablet's public record from the phone's upload. It builds an account of its own
    // (through a device it controls) that contains the tablet, and sends the tablet there. It never saw the
    // QR code, so it can only invent the pairing confirmation.
    await intruder.createAccount(fictitiousBudget(TODAY));
    const accounts = [...server.store.accounts.values()];
    const real = accounts.find(a => a.log.length === 2)!;
    const fake = accounts.find(a => a.log.length === 1)!;
    const tabletId = Object.keys(real.logState.devices).find(
      id => real.logState.devices[id].addedBy === 'device',
    )!;
    const own = (await intruderStore.loadDevice())!;
    const added = signStatement(
      {
        ...nextPosition(fake.logState),
        createdAt: 0,
        signer: { kind: 'device', deviceId: own.record.deviceId },
        body: { kind: 'add-device', device: real.logState.devices[tabletId].record },
      },
      own.secrets.signSecret,
      new Uint8Array(32).fill(3),
    );
    fake.log = [...fake.log, added];
    fake.logState = replayDeviceLog(fake.log);
    fake.confirmations.set(tabletId, new Uint8Array(32).fill(7));
    server.store.devices.set(tabletId, fake.id);

    await expect(tablet.completePairing()).rejects.toMatchObject({ code: 'pairing-mismatch' });
    expect((await tablet.status()).linked).toBe(false);
  });

  it('refuses a statement forged by the server in the device log', async () => {
    const { server, client, store } = setupWithStores();
    const phone = client(11);
    const tablet = client(22);
    const intruderStore = store();
    const intruder = client(99, undefined, intruderStore);
    await phone.createAccount(fictitiousBudget(TODAY));
    await pair(phone, tablet);
    await intruder.createAccount(fictitiousBudget(TODAY));
    const real = [...server.store.accounts.values()].find(a => a.log.length === 2)!;
    const own = (await intruderStore.loadDevice())!;
    // The server appends a statement adding a device of its own, signed by a key outside the account.
    real.log = [
      ...real.log,
      signStatement(
        {
          ...nextPosition(real.logState),
          createdAt: 0,
          signer: { kind: 'device', deviceId: own.record.deviceId },
          body: { kind: 'add-device', device: own.record },
        },
        own.secrets.signSecret,
        new Uint8Array(32).fill(3),
      ),
    ];
    await expect(phone.sync(null, TODAY)).rejects.toBeInstanceOf(DeviceLogError);
    await expect(tablet.sync(null, TODAY)).rejects.toBeInstanceOf(DeviceLogError);
  });

  it('detects a tampered, forged or rolled back version', async () => {
    const { server, client } = setup();
    const phone = client(11);
    const tablet = client(22);
    const budget = fictitiousBudget(TODAY);
    await phone.createAccount(budget);
    await pair(phone, tablet);
    await tablet.sync(null, TODAY);
    await phone.sync(withTx(budget, 'p-1', 'Un', 100), TODAY);
    const account = [...server.store.accounts.values()][0];

    // Tampered ciphertext.
    const stored = account.versions.get(2)!;
    const tampered = stored.slice();
    tampered[120] ^= 1;
    account.versions.set(2, tampered);
    await expect(tablet.sync(null, TODAY)).rejects.toMatchObject({ code: 'invalid-data' });
    // Even when the server also announces the hash of the tampered version, the signature fails.
    const head2 = account.head;
    account.head = { number: 2, hash: parseVersion(tampered).hash };
    await expect(tablet.sync(null, TODAY)).rejects.toBeInstanceOf(SyncCryptoError);
    account.head = head2;
    account.versions.set(2, stored);
    expect((await tablet.sync(null, TODAY)).version).toBe(2);

    // Rolled back head.
    const head = account.head;
    account.head = { number: 1, hash: Buffer.alloc(32) };
    await expect(tablet.sync(null, TODAY)).rejects.toMatchObject({ code: 'rollback' });
    account.head = head;
  });

  it('refuses a version written by another device than the session, and unknown devices', async () => {
    const { server, client } = setup();
    const phone = client(11);
    await phone.createAccount(fictitiousBudget(TODAY));
    const stranger = client(66);
    await stranger.createPairingOffer();
    expect(await stranger.completePairing()).toBe('waiting');
    await expect(stranger.sync(null, TODAY)).rejects.toMatchObject({ code: 'not-linked' });
    const transport = memoryTransport(server);
    const response = await transport({
      method: 'POST',
      path: '/v0/auth/challenge',
      body: { deviceId: '00'.repeat(16) },
    });
    expect(response.status).toBe(404);
  });

  it('requires the caller to acknowledge the draft protocol', () => {
    const { server } = setup();
    expect(() =>
      createSyncClient({
        transport: memoryTransport(server),
        store: memorySyncStore(),
        serverId: SERVER_ID,
        random: seededRandom(1),
        now: () => 0,
        acknowledge: 'real data' as never,
      }),
    ).toThrow(/fictitious/);
  });

  it('refuses a challenge from another server', async () => {
    const { server, client, store } = setupWithStores();
    const shared = store();
    await client(11, undefined, shared).createAccount(fictitiousBudget(TODAY));
    const lying: SyncTransport = async request => {
      const response = await memoryTransport(server)(request);
      if (request.path === '/v0/auth/challenge' && response.status === 200) {
        return { ...response, body: { ...(response.body as object), serverId: 'other-server' } };
      }
      return response;
    };
    await expect(client(12, lying, shared).sync(null, TODAY)).rejects.toMatchObject({
      code: 'server-mismatch',
    });
  });
});
