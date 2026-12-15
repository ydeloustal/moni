/**
 * Two devices with the real sync client, the in-memory development server and the automatic sync engine:
 * they change the same data, one of them offline, and end up with the same budget without losing work.
 * Fictitious data only (the sync format is a draft).
 * @jest-environment node
 */
import {
  createSyncClient,
  DRAFT_PROTOCOL_ACK,
  type SyncClient,
} from '@/features/sync/services/syncClient';
import { memorySyncStore } from '@/features/sync/services/syncStore';
import type { SyncTransport } from '@/features/sync/services/transport';
import type { BudgetState } from '@/types/domain';
import { fictitiousBudget, fictitiousTx } from '../../../../../server/sync-dev/fictitiousBudget';
import { createDevSyncServer } from '../../../../../server/sync-dev/handler';
import { memoryTransport } from '../../../../../server/sync-dev/memoryTransport';
import { createSyncEngine, type SyncEngine } from '../syncEngine';
import { createSyncStateStore, type SyncStateStore } from '../syncState';

const TODAY = '2026-12-14';
const SERVER_ID = 'moni-sync-dev';

function seededRandom(seed: number) {
  let x = seed;
  return (length: number) =>
    Uint8Array.from({ length }, () => {
      x = (x * 1103515245 + 12345) >>> 0;
      return (x >>> 16) & 0xff;
    });
}

interface Device {
  client: SyncClient;
  engine: SyncEngine;
  status: SyncStateStore;
  /** The device's local budget (what budgetStore holds in the app). */
  local: BudgetState | null;
  online: boolean;
  /** Local change, as a screen would commit it. */
  edit(fn: (state: BudgetState) => BudgetState): void;
}

function setup() {
  const server = createDevSyncServer({
    serverId: SERVER_ID,
    random: seededRandom(1),
    now: Date.now,
  });
  const device = (seed: number, local: BudgetState | null): Device => {
    const status = createSyncStateStore();
    const d = { status, local, online: true } as Device;
    const transport: SyncTransport = async request => {
      if (!d.online) throw new TypeError('Network request failed');
      return memoryTransport(server)(request);
    };
    d.client = createSyncClient({
      transport,
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random: seededRandom(seed),
      now: Date.now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
    // Same steps as syncNow (src/features/account/services/syncService.ts).
    const sync = async () => {
      if (!(await d.client.status()).linked) return null;
      const result = await d.client.sync(d.local, TODAY);
      if (result.downloaded) d.local = result.state;
      return result;
    };
    d.engine = createSyncEngine({ isSignedIn: async () => true, sync, state: status });
    d.edit = fn => {
      d.local = fn(d.local as BudgetState);
      d.engine.notifyChange();
    };
    return d;
  };
  return { device };
}

async function pair(first: SyncClient, second: SyncClient) {
  const offer = await second.createPairingOffer();
  await second.completePairing();
  await first.approvePairing(offer);
  expect(await second.completePairing()).toBe('paired');
}

/** Lets simulated time pass until `done()` (100 ms steps, at most `limitMs`). */
async function until(done: () => boolean, limitMs = 10 * 60_000) {
  for (let t = 0; t < limitMs && !done(); t += 100) await jest.advanceTimersByTimeAsync(100);
  expect(done()).toBe(true);
}

const mapRule =
  (id: string, fn: (r: BudgetState['rules'][number]) => object) => (s: BudgetState) => ({
    ...s,
    rules: s.rules.map(r => (r.id === id ? { ...r, ...fn(r) } : r)),
  });
const mapTx = (id: string, fn: (t: BudgetState['txs'][number]) => object) => (s: BudgetState) => ({
  ...s,
  txs: s.txs.map(t => (t.id === id ? { ...t, ...fn(t) } : t)),
});

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 14, 9) });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('two devices with automatic sync', () => {
  it('converge without losing work when both change the same data, one of them offline', async () => {
    const { device } = setup();
    const budget = fictitiousBudget(TODAY);
    const phone = device(11, budget);
    const tablet = device(22, null);
    await phone.client.createAccount(budget);
    await pair(phone.client, tablet.client);

    phone.engine.start();
    tablet.engine.start();
    await until(
      () =>
        phone.status.getSnapshot().kind === 'synced' &&
        tablet.status.getSnapshot().kind === 'synced',
    );
    expect(tablet.local).toEqual(budget);

    // The phone loses the network; both keep working on the same budget.
    phone.online = false;
    phone.edit(mapTx('f-courses', () => ({ amount: 7000 }))); // same operation, other field
    phone.edit(mapRule('f-loyer', () => ({ amount: 73000 }))); // same field: real conflict
    phone.edit(s => ({ ...s, rules: s.rules.filter(r => r.id !== 'f-box') })); // deleted here…
    phone.edit(s => ({
      ...s,
      txs: [...s.txs, fictitiousTx('p-resto', 'Restaurant', 4200, TODAY)],
    }));

    tablet.edit(mapTx('f-courses', t => ({ note: `${t.note} — marché` })));
    tablet.edit(mapRule('f-loyer', () => ({ amount: 74000 })));
    tablet.edit(mapRule('f-box', r => ({ name: `${r.name} fibre` }))); // …edited there
    tablet.edit(s => ({ ...s, txs: [...s.txs, fictitiousTx('t-livre', 'Livre', 1990, TODAY)] }));

    await until(
      () =>
        phone.status.getSnapshot().kind === 'pending' &&
        tablet.status.getSnapshot().kind === 'synced',
    );
    expect(phone.status.getSnapshot()).toMatchObject({ kind: 'pending', offline: true });
    const phoneWork = phone.local;

    // Still offline for a while: the changes stay on the phone, nothing is lost.
    await jest.advanceTimersByTimeAsync(60_000);
    expect(phone.local).toBe(phoneWork);

    // Network back: the phone's next retry merges and uploads; the tablet gets it at its next check.
    phone.online = true;
    await until(() => phone.status.getSnapshot().kind === 'synced');
    await jest.advanceTimersByTimeAsync(60_000);
    await until(() => tablet.status.getSnapshot().kind === 'synced');

    expect(tablet.local).toEqual(phone.local);
    const result = phone.local as BudgetState;
    const courses = result.txs.find(t => t.id === 'f-courses');
    expect(courses).toMatchObject({ amount: 7000, note: expect.stringContaining('marché') });
    expect(result.txs.map(t => t.id).sort()).toEqual(['f-courses', 'p-resto', 't-livre']);
    // Deleted on one device, edited on the other: the edit is kept.
    expect(result.rules.find(r => r.id === 'f-box')?.name).toContain('fibre');
    // Same field changed on both: the version that reached the server first wins, on both devices.
    expect(result.rules.find(r => r.id === 'f-loyer')?.amount).toBe(74000);

    phone.engine.stop();
    tablet.engine.stop();
  });
});
