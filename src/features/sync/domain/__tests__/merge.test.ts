import { sanitizeState } from '@/features/backup/domain/sanitize';
import {
  addRule,
  addTx,
  deleteRule,
  deleteTx,
  setBalance,
  setPaid,
  updateRule,
  updateSettings,
  updateTx,
} from '@/features/budget/domain/actions';
import { ruleKey, txKey } from '@/features/budget/domain/keys';
import { addCategory, deleteCategory, updateCategory } from '@/features/categories/domain/actions';
import { DEFAULT_CATEGORIES } from '@/features/categories/domain/defaults';
import { addGoal, deleteGoal, updateGoal } from '@/features/goals/domain/goals';
import {
  addSavings,
  addSavingsMovement,
  deleteSavingsMovement,
  setSavingsBalance,
  updateSavings,
} from '@/features/savings/domain/actions';
import { account, rng, rule, state, tx } from '@/test/fixtures';
import type { BudgetState } from '@/types/domain';
import { mergeStates, SchemaMismatchError, type MergeResult, type Side } from '../merge';

const TODAY = '2026-12-10';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as object).forEach(deepFreeze);
  }
  return value;
}

/** Merges frozen copies: any mutation of an input throws. */
function merge(
  base: BudgetState | null,
  local: BudgetState,
  remote: BudgetState,
  prefer: Side = 'local',
): MergeResult {
  return mergeStates(base && deepFreeze(base), deepFreeze(local), deepFreeze(remote), { prefer });
}

const ids = (list: readonly { id: string }[]) => list.map(x => x.id);

const BASE = state({
  rules: [
    rule({ id: 'loyer', amount: 80000 }),
    rule({ id: 'salaire', kind: 'inc', amount: 200000, categoryId: null }),
  ],
  txs: [
    tx({ id: 'courses', amount: 4500, date: '2026-10-12' }),
    tx({ id: 'cine', amount: 1200, date: '2026-10-20' }),
  ],
  savings: [
    account({
      id: 'livret',
      balanceDate: '2026-10-01',
      movements: [{ id: 'm1', date: '2026-10-15', amount: 5000 }],
    }),
  ],
  goals: [{ id: 'velo', name: 'Vélo', target: 50000, saved: 10000 }],
  paid: { [txKey('courses')]: true },
});

describe('mergeStates: one side only', () => {
  it('returns the base when nobody changed anything', () => {
    const result = merge(BASE, BASE, BASE);
    expect(result.state).toBe(BASE);
    expect(result.conflicts).toEqual([]);
  });

  it('takes a local-only change as is, keeping the local object', () => {
    const local = updateTx(
      addTx(BASE, tx({ id: 'pain', amount: 150, date: '2026-12-01' }), TODAY, 'pain'),
      'cine',
      {
        amount: 1500,
      },
    );
    const result = merge(BASE, local, BASE);
    expect(result.state).toBe(local);
    expect(result.conflicts).toEqual([]);
  });

  it('takes a remote-only change as is, keeping the remote object', () => {
    const remote = deleteRule(setBalance(BASE, 70000, '2026-11-30', {}), 'loyer');
    const result = merge(BASE, BASE, remote);
    expect(result.state).toBe(remote);
    expect(result.conflicts).toEqual([]);
  });

  it('accepts the same change made on both sides without conflict', () => {
    const local = updateRule(BASE, 'loyer', { amount: 82000 });
    const remote = updateRule(BASE, 'loyer', { amount: 82000 });
    const result = merge(BASE, local, remote);
    expect(result.state).toEqual(local);
    expect(result.conflicts).toEqual([]);
  });
});

describe('mergeStates: both sides', () => {
  it('combines changes made to different elements', () => {
    const local = addTx(BASE, tx({ id: 'pain', amount: 150, date: '2026-12-01' }), TODAY, 'pain');
    const remote = updateRule(BASE, 'loyer', { amount: 82000 });
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(ids(merged.txs)).toEqual(['courses', 'cine', 'pain']);
    expect(merged.rules.find(r => r.id === 'loyer')?.amount).toBe(82000);
    expect(conflicts).toEqual([]);
  });

  it('combines changes made to different fields of the same element', () => {
    const local = updateRule(BASE, 'loyer', { name: 'Loyer appartement' });
    const remote = updateRule(BASE, 'loyer', { amount: 82000 });
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.rules.find(r => r.id === 'loyer')).toMatchObject({
      name: 'Loyer appartement',
      amount: 82000,
    });
    expect(conflicts).toEqual([]);
  });

  it('settles a real conflict with `prefer` and reports it', () => {
    const local = updateTx(BASE, 'cine', { amount: 1300 });
    const remote = updateTx(BASE, 'cine', { amount: 1400 });
    const keepLocal = merge(BASE, local, remote, 'local');
    const keepRemote = merge(BASE, local, remote, 'remote');
    expect(keepLocal.state.txs.find(t => t.id === 'cine')?.amount).toBe(1300);
    expect(keepRemote.state.txs.find(t => t.id === 'cine')?.amount).toBe(1400);
    expect(keepLocal.conflicts).toEqual([
      { kind: 'edit-edit', area: 'txs', id: 'cine', fields: ['amount'], kept: 'local' },
    ]);
  });

  it('never mixes the two halves of a linked pair of fields', () => {
    const local = updateRule(BASE, 'loyer', { from: '2026-05', to: '2026-08' });
    const remote = updateRule(BASE, 'loyer', { from: '2026-09', to: '2026-12' });
    const { state: merged } = merge(BASE, local, remote, 'remote');
    expect(merged.rules.find(r => r.id === 'loyer')).toMatchObject({
      from: '2026-09',
      to: '2026-12',
    });
  });

  it('deletes what one side deleted and the other did not touch', () => {
    const local = deleteTx(BASE, 'courses');
    const remote = updateTx(BASE, 'cine', { note: 'avec Léa' });
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(ids(merged.txs)).toEqual(['cine']);
    expect(merged.paid).toEqual({});
    expect(conflicts).toEqual([]);
  });

  it('keeps an element deleted on one side but edited on the other', () => {
    const local = deleteTx(BASE, 'cine');
    const remote = updateTx(BASE, 'cine', { amount: 1500 });
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.txs.find(t => t.id === 'cine')?.amount).toBe(1500);
    expect(conflicts).toEqual([{ kind: 'edit-delete', area: 'txs', id: 'cine', kept: 'remote' }]);
  });

  it('removes the category of an element added against a category deleted on the other side', () => {
    const local = deleteCategory(BASE, 'transport', 'logement');
    const remote = addTx(
      BASE,
      tx({ id: 'essence', amount: 6000, date: '2026-12-02', categoryId: 'transport' }),
      TODAY,
      'essence',
    );
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.categories.some(c => c.id === 'transport')).toBe(false);
    expect(merged.txs.find(t => t.id === 'essence')?.categoryId).toBeNull();
    expect(conflicts).toEqual([{ kind: 'reference', area: 'txs', id: 'essence' }]);
  });

  it('moves an element added against a deleted category to the replacement chosen there', () => {
    const base = addTx(
      BASE,
      tx({ id: 'bus', amount: 200, date: '2026-10-05', categoryId: 'transport' }),
      TODAY,
      'bus',
    );
    // Deleted on one side, its operations moved to "logement"…
    const local = deleteCategory(base, 'transport', 'logement');
    // …while the other side, offline, added an operation and a rule in it.
    const remote = addRule(
      addTx(
        base,
        tx({ id: 'essence', amount: 6000, date: '2026-12-02', categoryId: 'transport' }),
        TODAY,
        'essence',
      ),
      rule({ id: 'navigo', amount: 8640, categoryId: 'transport' }),
      'navigo',
    );
    const { state: merged, conflicts } = merge(base, local, remote);
    expect(merged.txs.find(t => t.id === 'bus')?.categoryId).toBe('logement');
    expect(merged.txs.find(t => t.id === 'essence')?.categoryId).toBe('logement');
    expect(merged.rules.find(r => r.id === 'navigo')?.categoryId).toBe('logement');
    expect(conflicts).toEqual([
      { kind: 'reference', area: 'rules', id: 'navigo' },
      { kind: 'reference', area: 'txs', id: 'essence' },
    ]);
  });

  it('does not guess a replacement when the deleting side moved elements to several categories', () => {
    const base = addTx(
      addTx(
        BASE,
        tx({ id: 'bus', amount: 200, date: '2026-10-05', categoryId: 'transport' }),
        TODAY,
        'bus',
      ),
      tx({ id: 'taxi', amount: 2500, date: '2026-10-06', categoryId: 'transport' }),
      TODAY,
      'taxi',
    );
    const local = updateTx(deleteCategory(base, 'transport', 'logement'), 'taxi', {
      categoryId: 'loisirs',
    });
    const remote = addTx(
      base,
      tx({ id: 'essence', amount: 6000, date: '2026-12-02', categoryId: 'transport' }),
      TODAY,
      'essence',
    );
    const { state: merged } = merge(base, local, remote);
    expect(merged.txs.find(t => t.id === 'essence')?.categoryId).toBeNull();
  });

  it('keeps the order changed by one side and places the other side’s additions', () => {
    const [first, second, ...rest] = BASE.categories;
    const remote: BudgetState = { ...BASE, categories: [second!, first!, ...rest] };
    const local = addCategory(BASE, { name: 'Animaux', color: '#aa5500', need: true }, 'animaux');
    const { state: merged } = merge(BASE, local, remote);
    expect(ids(merged.categories)).toEqual([...ids(remote.categories), 'animaux']);
  });
});

describe('mergeStates: account balance', () => {
  it('keeps a new balance typed on one side and drops the ticks made on the old one', () => {
    const local = setBalance(BASE, 90000, '2026-12-01', { [ruleKey('loyer', '2026-12')]: true });
    const remote = setPaid(BASE, txKey('cine'), true);
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.settings).toMatchObject({ balance: 90000, balanceDate: '2026-12-01' });
    expect(merged.marks).toEqual(local.marks);
    expect(merged.paid).toEqual({});
    expect(conflicts).toEqual([
      { kind: 'balance', area: 'settings', id: 'settings', kept: 'local' },
    ]);
  });

  it('keeps the most recent balance when both sides typed one', () => {
    const local = setBalance(BASE, 90000, '2026-12-05', {});
    const remote = setBalance(BASE, 85000, '2026-12-08', {});
    for (const prefer of ['local', 'remote'] as const) {
      const { state: merged, conflicts } = merge(BASE, local, remote, prefer);
      expect(merged.settings).toMatchObject({ balance: 85000, balanceDate: '2026-12-08' });
      expect(conflicts).toEqual([
        { kind: 'balance', area: 'settings', id: 'settings', kept: 'remote' },
      ]);
    }
  });

  it('merges ticks key by key while the balance is unchanged', () => {
    const local = setPaid(BASE, txKey('cine'), true);
    const remote = setPaid(BASE, txKey('courses'), false);
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.paid).toEqual({ [txKey('cine')]: true });
    expect(conflicts).toEqual([]);
  });

  it('keeps the most recent backup date', () => {
    const local = updateSettings(BASE, { lastBackupAt: '2026-12-01' });
    const remote = updateSettings(BASE, { lastBackupAt: '2026-12-09', buffer: 8000 });
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.settings).toMatchObject({ lastBackupAt: '2026-12-09', buffer: 8000 });
    expect(conflicts).toEqual([]);
  });
});

describe('mergeStates: savings accounts', () => {
  it('unites movements added on both sides', () => {
    const local = addSavingsMovement(BASE, 'livret', { date: '2026-11-02', amount: 2000 }, 'm2');
    const remote = addSavingsMovement(BASE, 'livret', { date: '2026-10-20', amount: -1000 }, 'm3');
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(ids(merged.savings[0]!.movements)).toEqual(['m1', 'm3', 'm2']);
    expect(conflicts).toEqual([]);
  });

  it('keeps later movements after a new savings balance and reports earlier ones', () => {
    const local = setSavingsBalance(BASE, 'livret', 1_200_000, '2026-11-15');
    const remote = addSavingsMovement(
      addSavingsMovement(BASE, 'livret', { date: '2026-11-01', amount: 3000 }, 'avant'),
      'livret',
      { date: '2026-11-20', amount: 4000 },
      'apres',
    );
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.savings[0]).toMatchObject({ balance: 1_200_000, balanceDate: '2026-11-15' });
    expect(ids(merged.savings[0]!.movements)).toEqual(['apres']);
    expect(conflicts).toEqual([
      { kind: 'savings-balance', area: 'savings', id: 'livret', kept: 'local' },
    ]);
  });

  it('merges the other fields of an account field by field', () => {
    const local = updateSavings(BASE, 'livret', { name: 'Livret A de Léa' });
    const remote = deleteSavingsMovement(BASE, 'livret', 'm1');
    const { state: merged, conflicts } = merge(BASE, local, remote);
    expect(merged.savings[0]).toMatchObject({ name: 'Livret A de Léa', movements: [] });
    expect(conflicts).toEqual([]);
  });
});

describe('mergeStates: no common base (first link)', () => {
  it('unites two independent states', () => {
    const local = addTx(BASE, tx({ id: 'pain', amount: 150, date: '2026-12-01' }), TODAY, 'pain');
    const remote = addGoal(BASE, { name: 'Vacances', target: 100000, saved: 0 }, 'vacances');
    const { state: merged, conflicts } = merge(null, local, remote);
    expect(ids(merged.txs)).toContain('pain');
    expect(ids(merged.goals)).toEqual(['velo', 'vacances']);
    expect(conflicts).toEqual([]);
  });

  it('reports every divergence of an element present on both sides', () => {
    const local = updateGoal(BASE, 'velo', { saved: 12000 });
    const remote = updateGoal(BASE, 'velo', { saved: 15000 });
    const { conflicts } = merge(null, local, remote, 'remote');
    expect(conflicts).toEqual([
      { kind: 'edit-edit', area: 'goals', id: 'velo', fields: ['saved'], kept: 'remote' },
    ]);
  });
});

describe('mergeStates: safety', () => {
  it('refuses states of different schema versions', () => {
    const newer = { ...BASE, schemaVersion: BASE.schemaVersion + 1 };
    expect(() => mergeStates(BASE, BASE, newer, { prefer: 'local' })).toThrow(SchemaMismatchError);
  });
});

/* ---------- random scenarios built with the real domain actions ---------- */

const MONTHS = ['2026-09', '2026-10', '2026-11', '2026-12'];
const PROTECTED_CATEGORY = DEFAULT_CATEGORIES[0]!.id;

function randomEdits(start: BudgetState, r: () => number, count: number, tag: string): BudgetState {
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(r() * list.length)];
  const amount = () => 100 + Math.floor(r() * 200_000);
  const day = () => `${pick(MONTHS)}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
  const category = (s: BudgetState) => pick(s.categories)?.id ?? null;
  let s = start;
  for (let n = 0; n < count; n++) {
    const id = `${tag}${n}`;
    const t = pick(s.txs);
    const ru = pick(s.rules);
    const ac = pick(s.savings);
    const g = pick(s.goals);
    const c = pick(s.categories.filter(x => x.id !== PROTECTED_CATEGORY));
    switch (Math.floor(r() * 18)) {
      case 0:
        s = addTx(s, tx({ id, amount: amount(), date: day(), categoryId: category(s) }), TODAY, id);
        break;
      case 1:
        if (t) s = updateTx(s, t.id, r() < 0.5 ? { amount: amount() } : { note: `note ${id}` });
        break;
      case 2:
        if (t) s = deleteTx(s, t.id);
        break;
      case 3:
        s = addRule(s, rule({ id, amount: amount(), categoryId: category(s) }), id);
        break;
      case 4:
        if (ru)
          s = updateRule(
            s,
            ru.id,
            r() < 0.5 ? { amount: amount() } : { from: pick(MONTHS)!, to: pick(MONTHS)! },
          );
        break;
      case 5:
        if (ru) s = deleteRule(s, ru.id);
        break;
      case 6:
        if (t) s = setPaid(s, txKey(t.id), r() < 0.7);
        else if (ru) s = setPaid(s, ruleKey(ru.id, pick(MONTHS)!), r() < 0.7);
        break;
      case 7:
        s = setBalance(s, amount(), day(), t ? { [txKey(t.id)]: r() < 0.5 } : {});
        break;
      case 8:
        s = addCategory(s, { name: `Cat ${id}`, color: '#123456', need: r() < 0.5 }, id);
        break;
      case 9:
        if (c) s = updateCategory(s, c.id, { name: `Renommée ${id}` });
        break;
      case 10:
        if (c) s = deleteCategory(s, c.id, PROTECTED_CATEGORY);
        break;
      case 11:
        s = addSavings(s, { ...account(), name: `Livret ${id}` }, id);
        break;
      case 12:
        if (ac) s = setSavingsBalance(s, ac.id, amount(), day());
        break;
      case 13:
        if (ac) s = addSavingsMovement(s, ac.id, { date: day(), amount: amount() - 50_000 }, id);
        break;
      case 14:
        if (ac?.movements[0]) s = deleteSavingsMovement(s, ac.id, ac.movements[0].id);
        break;
      case 15:
        s = addGoal(s, { name: `Objectif ${id}`, target: amount(), saved: 0 }, id);
        break;
      case 16:
        if (g) s = r() < 0.5 ? updateGoal(s, g.id, { saved: amount() }) : deleteGoal(s, g.id);
        break;
      default:
        s = updateSettings(s, { buffer: amount() });
    }
  }
  return s;
}

describe('mergeStates: 500 random scenarios', () => {
  const r = rng(2026);
  const scenarios = Array.from({ length: 500 }, (_, n) => {
    const base = randomEdits(BASE, r, 1 + Math.floor(r() * 15), `b${n}x`);
    return {
      base,
      local: randomEdits(base, r, Math.floor(r() * 8), `l${n}x`),
      remote: randomEdits(base, r, Math.floor(r() * 8), `r${n}x`),
      prefer: (r() < 0.5 ? 'local' : 'remote') as Side,
    };
  });

  it('takes one-sided and identical changes exactly, without conflict', () => {
    for (const { base, local } of scenarios) {
      for (const [l, r] of [
        [local, base],
        [base, local],
      ] as const) {
        const oneSided = merge(base, l, r);
        expect(oneSided.state).toEqual(local);
        expect(oneSided.conflicts).toEqual([]);
      }
      const same = merge(base, local, local);
      expect(same.state).toEqual(local);
      expect(same.conflicts).toEqual([]);
    }
  });

  it('produces valid, deterministic states that keep every addition', () => {
    for (const { base, local, remote, prefer } of scenarios) {
      const result = merge(base, local, remote, prefer);
      expect(mergeStates(base, local, remote, { prefer })).toEqual(result);
      // Already valid: the import validation changes nothing.
      expect(sanitizeState(JSON.parse(JSON.stringify(result.state)), TODAY)).toEqual(result.state);

      for (const key of ['categories', 'rules', 'txs', 'savings', 'goals'] as const) {
        const before = new Set(ids(base[key]));
        const merged = new Set(ids(result.state[key]));
        for (const side of [local, remote]) {
          for (const id of ids(side[key])) {
            if (!before.has(id)) expect(merged.has(id)).toBe(true);
          }
        }
      }
    }
  });

  it('gives the same result whichever device merges', () => {
    for (const { base, local, remote, prefer } of scenarios) {
      const other: Side = prefer === 'local' ? 'remote' : 'local';
      expect(merge(base, remote, local, other).state).toEqual(
        merge(base, local, remote, prefer).state,
      );
    }
  });

  it('cover every kind of conflict', () => {
    const kinds = new Set(
      scenarios.flatMap(({ base, local, remote, prefer }) =>
        merge(base, local, remote, prefer).conflicts.map(c => c.kind),
      ),
    );
    expect([...kinds].sort()).toEqual([
      'balance',
      'edit-delete',
      'edit-edit',
      'reference',
      'savings-balance',
    ]);
  });

  it('only deletes what one side deleted without the other editing it', () => {
    for (const { base, local, remote, prefer } of scenarios) {
      const { state: merged } = merge(base, local, remote, prefer);
      for (const key of ['rules', 'txs', 'goals'] as const) {
        const kept = new Set(ids(merged[key]));
        for (const item of base[key]) {
          const l = local[key].find(x => x.id === item.id);
          const rr = remote[key].find(x => x.id === item.id);
          const deletedSomewhere = !l || !rr;
          const editedElsewhere = (l && l !== item) || (rr && rr !== item);
          if (deletedSomewhere && !editedElsewhere) expect(kept.has(item.id)).toBe(false);
          if (!deletedSomewhere) expect(kept.has(item.id)).toBe(true);
        }
      }
    }
  });
});
