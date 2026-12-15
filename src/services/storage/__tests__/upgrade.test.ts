/**
 * Upgrade of the data written by the last published version (storage version 2: budget, snapshots and
 * account sync state) to the current one (version 3: safety copies). Nothing is lost, the copies work.
 */
import 'fake-indexeddb/auto';
import { Dexie } from 'dexie';
import { emptyState } from '@/features/budget/domain/state';
import { account, rule, state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import type { BudgetRepository } from '../types';
import { createIndexedDbRepository } from '../indexedDbRepository';
import { listSafetyCopies, loadBudget, saveSafetyCopy, serializeSnapshot } from '../persistence';
import { LATEST_SQLITE_VERSION, SQLITE_MIGRATIONS } from '../sqlite/migrations';
import { createSqliteRepository, migrate } from '../sqlite/sqliteRepository';
import { nodeSqlite } from './nodeSqlite';

const TODAY = '2026-12-15';
const SYNC_STATE = JSON.stringify({ version: 1, accountId: 'AAAA', budgetOwner: 'alice' });

function budget(): BudgetState {
  return state(
    {
      rules: [rule({ id: 'loyer', amount: 55000, day: 5 })],
      txs: [tx({ id: 'c1', amount: 4210, date: '2026-10-12', note: 'courses' })],
      savings: [account({ id: 'la', product: 'livret-a' })],
      goals: [{ id: 'g', name: 'Voyage', target: 200000, saved: 15000 }],
      marks: { 'loyer|2026-10': true },
      paid: { 't:c1': true },
    },
    { balance: -4210 },
  );
}

/** Budget, snapshots and sync state read back as written; the new safety copies work. */
async function checkUpgraded(
  repository: BudgetRepository,
  expected: (loaded: BudgetState) => void,
  snapshot: string,
) {
  await repository.open();
  expect(await repository.readSnapshots()).toEqual([snapshot]);
  const loaded = await loadBudget(repository, TODAY);
  expect(loaded.kind).toBe('ok');
  expected((loaded as { state: BudgetState }).state);
  expect(await repository.readSyncState()).toBe(SYNC_STATE);
  await saveSafetyCopy(repository, budget(), 'alice');
  await saveSafetyCopy(repository, emptyState(TODAY), null);
  const copies = await listSafetyCopies(repository, TODAY);
  expect(copies.map(c => c.owner)).toEqual([null, 'alice']);
  expect(copies[1].state).toEqual(budget());
}

const userVersion = (db: ReturnType<typeof nodeSqlite>) =>
  (db.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

describe('upgrade from storage version 2', () => {
  it('SQLite: budget, snapshots and sync state intact, safety copies usable', async () => {
    const db = nodeSqlite();
    await migrate(
      db,
      SQLITE_MIGRATIONS.filter(m => m.version <= 2),
    );
    expect(userVersion(db)).toBe(2);
    // Rows as version 2 wrote them.
    const snapshot = serializeSnapshot(budget());
    db.raw.exec(`
      INSERT INTO settings (id, schema_version, balance, balance_date, buffer, sim_alt_rate, last_backup_at)
        VALUES (1, 1, -4210, '2026-10-22', 5000, NULL, '2026-10-01');
      INSERT INTO categories (id, position, name, color, need)
        VALUES ('alimentation', 0, 'Alimentation', '#2f9e44', 1);
      INSERT INTO transactions (id, position, kind, name, amount, category_id, date, note)
        VALUES ('c1', 0, 'exp', 'Courses', 4210, 'alimentation', '2026-10-12', 'marché');
      INSERT INTO goals (id, position, name, target, saved) VALUES ('g', 0, 'Voyage', 200000, 15000);
      INSERT INTO occurrence_paid (key) VALUES ('t:c1');
    `);
    db.raw
      .prepare('INSERT INTO snapshots (created_at, data) VALUES (?, ?)')
      .run('2026-12-01T10:00:00.000Z', snapshot);
    db.raw.prepare('INSERT INTO sync_state (id, data) VALUES (1, ?)').run(SYNC_STATE);

    await checkUpgraded(
      createSqliteRepository(async () => db),
      loaded => {
        expect(loaded.txs).toEqual([
          {
            id: 'c1',
            kind: 'exp',
            name: 'Courses',
            amount: 4210,
            categoryId: 'alimentation',
            date: '2026-10-12',
            note: 'marché',
          },
        ]);
        expect(loaded.goals).toEqual([{ id: 'g', name: 'Voyage', target: 200000, saved: 15000 }]);
        expect(loaded.paid).toEqual({ 't:c1': true });
        expect(loaded.settings).toMatchObject({ balance: -4210, lastBackupAt: '2026-10-01' });
      },
      snapshot,
    );
    expect(userVersion(db)).toBe(LATEST_SQLITE_VERSION);
  });

  it('IndexedDB: budget, snapshots and sync state intact, safety copies usable', async () => {
    const name = 'moni-upgrade-v2';
    const s = budget();
    const snapshot = serializeSnapshot(s);
    /** The schema of the last published version (2), as it was declared. */
    const v2 = new Dexie(name);
    v2.version(1).stores({
      categories: 'id, position',
      rules: 'id, position',
      txs: 'id, position, date',
      savings: 'id, position',
      goals: 'id, position',
      marks: 'key',
      paid: 'key',
      settings: 'id',
      snapshots: '++id',
    });
    v2.version(2).stores({ syncState: 'id' });
    await v2.open();
    const at = <T>(items: T[]) => items.map((item, position) => ({ ...item, position }));
    await v2.table('categories').bulkPut(at(s.categories));
    await v2.table('rules').bulkPut(at(s.rules));
    await v2.table('txs').bulkPut(at(s.txs));
    await v2.table('savings').bulkPut(at(s.savings));
    await v2.table('goals').bulkPut(at(s.goals));
    await v2
      .table('marks')
      .bulkPut(Object.entries(s.marks).map(([key, included]) => ({ key, included })));
    await v2.table('paid').bulkPut(Object.keys(s.paid).map(key => ({ key })));
    await v2.table('settings').put({ id: 1, schemaVersion: s.schemaVersion, ...s.settings });
    await v2.table('snapshots').add({ createdAt: '2026-12-01T10:00:00.000Z', data: snapshot });
    await v2.table('syncState').put({ id: 1, data: SYNC_STATE });
    expect(v2.verno).toBe(2);
    v2.close();

    await checkUpgraded(
      createIndexedDbRepository(name),
      loaded => expect(loaded).toEqual(s),
      snapshot,
    );
  });
});
