/**
 * Production rules of the sync server: every request carries a signed-in user (Supabase Auth), an account
 * belongs to one user, and a new device can join with the recovery code. Fictitious data only.
 * @jest-environment node
 */
import { utf8 } from '@/features/sync/domain/crypto/bytes';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import { fictitiousBudget, fictitiousTx, FICTITIOUS_MARKER } from '../../sync-dev/fictitiousBudget';
import { createDevSyncServer, storeContains, type DevSyncServer } from '../../sync-dev/handler';

const TODAY = '2026-12-14';
const SERVER_ID = 'moni-sync-test';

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

/** Transport of a device used by `userId` (undefined: nobody signed in). */
const as =
  (server: DevSyncServer, userId: string | undefined): SyncTransport =>
  async request =>
    roundTrip(await server.handle(roundTrip(request), { userId }));

function setup() {
  const now = () => Date.UTC(2026, 11, 14, 9);
  const server = createDevSyncServer({
    serverId: SERVER_ID,
    random: seededRandom(1),
    now,
    requireUser: true,
  });
  const client = (seed: number, userId: string | undefined) =>
    createSyncClient({
      transport: as(server, userId),
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  return { server, client };
}

describe('sync server with users', () => {
  it('refuses every request without a signed-in user', async () => {
    const { client } = setup();
    await expect(client(1, undefined).createAccount(fictitiousBudget(TODAY))).rejects.toMatchObject(
      {
        status: 401,
      },
    );
  });

  it('gives each user one account, invisible to the others', async () => {
    const { server, client } = setup();
    const alice = client(11, 'alice');
    await alice.createAccount(fictitiousBudget(TODAY));
    await expect(client(12, 'alice').createAccount(fictitiousBudget(TODAY))).rejects.toMatchObject({
      status: 409,
    });

    // Bob's device cannot log in as Alice's device, even with Alice's keys: same answer as unknown.
    const aliceDevice = Object.keys([...server.store.accounts.values()][0].logState.devices)[0];
    const asBob = await server.handle(
      { method: 'POST', path: '/v0/auth/challenge', body: { deviceId: aliceDevice } },
      { userId: 'bob' },
    );
    expect(asBob.status).toBe(404);
    const status = await server.handle(
      { method: 'GET', path: '/v0/accounts/mine' },
      { userId: 'bob' },
    );
    expect(status.body).toMatchObject({ accountId: null });
  });

  it('restores the budget on a new device with the recovery code', async () => {
    const { server, client } = setup();
    const phone = client(11, 'alice');
    const budget = fictitiousBudget(TODAY);
    const { recoveryCode } = await phone.createAccount(budget);
    const changed = { ...budget, txs: [...budget.txs, fictitiousTx('p-1', 'Pain', 250, TODAY)] };
    await phone.sync(changed, TODAY);

    // The phone is lost. A new phone, signed in as Alice, uses the code.
    const newPhone = client(33, 'alice');
    await newPhone.restoreWithRecoveryCode(recoveryCode);
    const restored = await newPhone.sync(null, TODAY);
    expect(restored.state).toEqual(changed);
    expect(storeContains(server.store, utf8(FICTITIOUS_MARKER))).toBe(false);
  });

  it('refuses a wrong recovery code and another user', async () => {
    const { client } = setup();
    const phone = client(11, 'alice');
    const { recoveryCode } = await phone.createAccount(fictitiousBudget(TODAY));
    const other = await client(44, 'carol').createAccount(fictitiousBudget(TODAY));

    await expect(
      client(55, 'alice').restoreWithRecoveryCode(other.recoveryCode),
    ).rejects.toMatchObject({ code: 'wrong-recovery-code' });
    await expect(client(56, 'alice').restoreWithRecoveryCode('pas un code')).rejects.toMatchObject({
      code: 'wrong-recovery-code',
    });
    // Bob holds Alice's code but is not Alice: he has no account to recover.
    await expect(client(57, 'bob').restoreWithRecoveryCode(recoveryCode)).rejects.toMatchObject({
      code: 'no-account',
    });
  });
});
