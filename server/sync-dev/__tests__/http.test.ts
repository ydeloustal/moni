/**
 * The same flow over real HTTP on the loopback interface.
 * @jest-environment node
 */
import { webcrypto } from 'node:crypto';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore } from '@/features/sync/services/syncStore';
import { fictitiousBudget } from '../fictitiousBudget';
import { createDevSyncServer } from '../handler';
import { assertLoopback, listen, type RunningServer } from '../http';
import { httpTransport, rawHttp } from '../httpTransport';

const TODAY = '2026-12-10';
const random = (length: number) => webcrypto.getRandomValues(new Uint8Array(length));

describe('development HTTP server', () => {
  let running: RunningServer;
  const sync = createDevSyncServer({ serverId: 'moni-sync-dev', random, now: Date.now });

  beforeAll(async () => {
    running = await listen(sync, { port: 0 });
  });
  afterAll(() => running.close());

  it('only listens on the loopback interface', () => {
    expect(() => assertLoopback('0.0.0.0')).toThrow(/loopback/);
    expect(() => assertLoopback('192.168.1.10')).toThrow(/loopback/);
    expect(() => assertLoopback('127.0.0.1')).not.toThrow();
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('runs account creation, pairing and sync over HTTP', async () => {
    const make = () =>
      createSyncClient({
        transport: httpTransport(running.url),
        store: memorySyncStore(),
        serverId: 'moni-sync-dev',
        random,
        now: Date.now,
        acknowledge: DRAFT_PROTOCOL_ACK,
      });
    const a = make();
    const b = make();
    const budget = fictitiousBudget(TODAY);
    await a.createAccount(budget);
    await a.approvePairing(await b.createPairingOffer());
    expect(await b.completePairing()).toBe('paired');
    expect((await b.sync(null, TODAY)).state).toEqual(budget);
  });

  it('answers malformed requests with a client error', async () => {
    const response = await rawHttp(running.url, {
      method: 'POST',
      path: '/v0/accounts',
      body: { genesis: 'not base64!' },
    });
    expect(response.status).toBe(400);
    expect(response.headers['x-moni-prototype']).toBe('fictitious-data-only');
    const broken = await rawHttp(running.url, { method: 'POST', path: '/v0/accounts' }, '{oops');
    expect(broken.status).toBe(400);
  });
});
