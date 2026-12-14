/**
 * Three-way merge of two states that diverged from a common base (the last state both devices agreed on).
 * Used by the device sync (sync client) to combine the server's version with the local changes (see
 * docs/SYNC_CONCEPTION.md, § 4.4, and docs/SYNC_CONFLITS.md).
 *
 * PURE: no clock, no randomness, no storage, inputs never mutated. Unchanged values keep their object
 * reference, so that `diffStates(local, merged)` only writes what the merge really changed.
 *
 * Rules:
 *  - elements are merged field by field; when both sides changed the same field differently, `prefer` wins
 *    and an `edit-edit` conflict is reported;
 *  - deleted on one side and untouched on the other → deleted; deleted on one side and edited on the other →
 *    the edited version is kept (`edit-delete`): nothing disappears silently;
 *  - the account balance (balance, date, marks, paid) and each savings balance (balance, date, movements)
 *    are merged as blocks, because typing a new balance rewrites the rest of the block;
 *  - an element brought back against a category deleted on the other side follows that category's
 *    replacement when it is clear, otherwise loses its category (`reference`);
 *  - without a base (first link of two devices), both states are united and every divergence is a conflict.
 */
import { parseRuleKey } from '@/features/budget/domain/keys';
import type {
  BudgetState,
  Category,
  Goal,
  Rule,
  SavingsAccount,
  SavingsMovement,
  Settings,
  Tx,
} from '@/types/domain';

export type Side = 'local' | 'remote';

export type ConflictArea =
  'categories' | 'rules' | 'txs' | 'savings' | 'goals' | 'marks' | 'paid' | 'settings';

export type ConflictKind =
  /** Both sides changed the same value differently: `kept` won. */
  | 'edit-edit'
  /** One side deleted what the other edited: the edited version was kept. */
  | 'edit-delete'
  /** Both sides typed a new account balance, or ticks made on the old balance were dropped. */
  | 'balance'
  /** Same for a savings account; movements dated before the kept balance were dropped. */
  | 'savings-balance'
  /** The element pointed to a category deleted on the other side: it lost its category. */
  | 'reference';

export interface MergeConflict {
  kind: ConflictKind;
  area: ConflictArea;
  /** Element id, occurrence key, or "settings". */
  id: string;
  /** Fields changed on both sides (`edit-edit`). */
  fields?: string[];
  /** Side whose version was kept (absent for `reference`). */
  kept?: Side;
}

export interface MergeOptions {
  /** Side kept when both sides changed the same value differently. */
  prefer: Side;
}

export interface MergeResult {
  state: BudgetState;
  /** What could not be merged automatically, in a stable order (to show to the user). */
  conflicts: MergeConflict[];
}

export class SchemaMismatchError extends Error {
  constructor() {
    super(
      'Les deux appareils n’utilisent pas la même version de Moni : mets-les à jour avant de synchroniser.',
    );
    this.name = 'SchemaMismatchError';
  }
}

interface Context {
  prefer: Side;
  conflicts: MergeConflict[];
}

type Plain = Record<string, unknown>;

/** Structural equality of plain data (JSON-like values). A missing key equals `undefined`. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  const x = a as Plain;
  const y = b as Plain;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) if (!same(x[k], y[k])) return false;
  return true;
}

/** Returns `local` or `remote` itself when the merged value equals one of them (keeps references). */
function reuse<T>(value: T, local: T, remote: T): T {
  if (value === local || value === remote) return value;
  if (same(value, local)) return local;
  if (same(value, remote)) return remote;
  return value;
}

interface Picked<V> {
  value: V;
  conflict: boolean;
}

/**
 * Three-way choice for one value. `hasBase` false = no common ancestor: a value present on one side only is
 * taken (union), two different values are a conflict.
 */
function pick<V>(
  base: V | undefined,
  hasBase: boolean,
  local: V,
  remote: V,
  prefer: Side,
): Picked<V> {
  if (same(local, remote)) return { value: local, conflict: false };
  if (hasBase) {
    if (same(local, base)) return { value: remote, conflict: false };
    if (same(remote, base)) return { value: local, conflict: false };
  } else {
    if (local === undefined) return { value: remote, conflict: false };
    if (remote === undefined) return { value: local, conflict: false };
  }
  return { value: prefer === 'local' ? local : remote, conflict: true };
}

/**
 * Field-by-field merge of one element. Fields listed together in `groups` are merged as one unit, so that
 * the result never mixes two incompatible halves (e.g. `from` of one side and `to` of the other).
 * Fields in `skip` are left out (the caller merges them).
 */
function mergeFields<T extends object>(
  base: T | undefined,
  local: T,
  remote: T,
  prefer: Side,
  groups: readonly (readonly string[])[] = [],
  skip: readonly string[] = [],
): { value: T; fields: string[] } {
  const b = base as Plain | undefined;
  const l = local as Plain;
  const r = remote as Plain;
  const units: string[][] = groups.map(g => [...g]);
  const grouped = new Set(groups.flat());
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    if (!grouped.has(k) && !skip.includes(k)) units.push([k]);
  }
  const out: Plain = {};
  const fields: string[] = [];
  const slice = (o: Plain | undefined, keys: string[]) =>
    o === undefined ? undefined : Object.fromEntries(keys.map(k => [k, o[k]]));
  for (const keys of units) {
    const picked = pick(slice(b, keys), b !== undefined, slice(l, keys), slice(r, keys), prefer);
    Object.assign(out, picked.value);
    if (picked.conflict) {
      fields.push(...keys.filter(k => !same(l[k], r[k])));
    }
  }
  return { value: out as T, fields };
}

type ItemMerger<T> = (base: T | undefined, local: T, remote: T, ctx: Context) => T;

function plainItem<T extends { id: string }>(
  area: ConflictArea,
  groups: readonly (readonly string[])[] = [],
): ItemMerger<T> {
  return (base, local, remote, ctx) => {
    const { value, fields } = mergeFields(base, local, remote, ctx.prefer, groups);
    if (fields.length > 0) {
      ctx.conflicts.push({ kind: 'edit-edit', area, id: local.id, fields, kept: ctx.prefer });
    }
    return reuse(value, local, remote);
  };
}

const sameSequence = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Merged order: the order of the side that changed it, then the other side's additions after their predecessor. */
function mergeOrder(
  baseIds: readonly string[] | null,
  localIds: readonly string[],
  remoteIds: readonly string[],
  kept: ReadonlySet<string>,
  prefer: Side,
): string[] {
  const reordered = (ids: readonly string[]): boolean => {
    if (baseIds === null) return false;
    const inIds = new Set(ids);
    const inBase = new Set(baseIds);
    return !sameSequence(
      baseIds.filter(id => inIds.has(id)),
      ids.filter(id => inBase.has(id)),
    );
  };
  const localMoved = reordered(localIds);
  const remoteMoved = reordered(remoteIds);
  const primarySide: Side =
    localMoved && !remoteMoved ? 'local' : remoteMoved && !localMoved ? 'remote' : prefer;
  const [primary, secondary] =
    primarySide === 'local' ? [localIds, remoteIds] : [remoteIds, localIds];

  const out = primary.filter(id => kept.has(id));
  const placed = new Set(out);
  let anchor: string | null = null;
  for (const id of secondary) {
    if (!kept.has(id)) continue;
    if (!placed.has(id)) {
      out.splice(anchor === null ? 0 : out.indexOf(anchor) + 1, 0, id);
      placed.add(id);
    }
    anchor = id;
  }
  return out;
}

function mergeCollection<T extends { id: string }>(
  area: ConflictArea,
  base: readonly T[] | null,
  local: readonly T[],
  remote: readonly T[],
  ctx: Context,
  mergeItem: ItemMerger<T>,
): T[] {
  const byId = (list: readonly T[] | null) => new Map((list ?? []).map(x => [x.id, x]));
  const b = byId(base);
  const l = byId(local);
  const r = byId(remote);
  const merged = new Map<string, T>();
  const ids = new Set([...l.keys(), ...r.keys()]);
  for (const id of ids) {
    const bi = b.get(id);
    const li = l.get(id);
    const ri = r.get(id);
    if (li && ri) {
      merged.set(id, mergeItem(bi, li, ri, ctx));
      continue;
    }
    const [present, side] = li ? ([li, 'local'] as const) : ([ri as T, 'remote'] as const);
    if (base === null || bi === undefined) {
      merged.set(id, present); // added on one side (or no common ancestor)
    } else if (!same(present, bi)) {
      // Deleted on one side, edited on the other: keep the edit, never lose it silently.
      merged.set(id, present);
      ctx.conflicts.push({ kind: 'edit-delete', area, id, kept: side });
    }
    // else: deleted on one side, untouched on the other → deleted.
  }
  const order = mergeOrder(
    base?.map(x => x.id) ?? null,
    local.map(x => x.id),
    remote.map(x => x.id),
    new Set(merged.keys()),
    ctx.prefer,
  );
  return order.map(id => merged.get(id) as T);
}

const has = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

function mergeMap<V>(
  area: ConflictArea,
  base: Readonly<Record<string, V>> | null,
  local: Readonly<Record<string, V>>,
  remote: Readonly<Record<string, V>>,
  ctx: Context,
): Record<string, V> {
  const out: Record<string, V> = {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const l = has(local, key) ? local[key] : undefined;
    const r = has(remote, key) ? remote[key] : undefined;
    const b = base && has(base, key) ? base[key] : undefined;
    const picked = pick(b, base !== null, l, r, ctx.prefer);
    if (picked.value !== undefined) out[key] = picked.value;
    if (picked.conflict) {
      const kind = l === undefined || r === undefined ? 'edit-delete' : 'edit-edit';
      ctx.conflicts.push({ kind, area, id: key, kept: ctx.prefer });
    }
  }
  return out;
}

/* ---------- savings accounts ---------- */

const savingsBlock = (a: SavingsAccount) => ({ balance: a.balance, balanceDate: a.balanceDate });
const byDate = (x: SavingsMovement, y: SavingsMovement) => x.date.localeCompare(y.date);

function mergeMovements(
  base: readonly SavingsMovement[] | null,
  local: readonly SavingsMovement[],
  remote: readonly SavingsMovement[],
  ctx: Context,
): SavingsMovement[] {
  return mergeCollection('savings', base, local, remote, ctx, plainItem('savings')).sort(byDate);
}

const mergeAccount: ItemMerger<SavingsAccount> = (base, local, remote, ctx) => {
  const others = mergeFields(
    base,
    local,
    remote,
    ctx.prefer,
    [['product', 'customRate']],
    ['balance', 'balanceDate', 'movements'],
  );
  if (others.fields.length > 0) {
    ctx.conflicts.push({
      kind: 'edit-edit',
      area: 'savings',
      id: local.id,
      fields: others.fields,
      kept: ctx.prefer,
    });
  }

  const localTyped = !same(savingsBlock(local), savingsBlock(base ?? remote));
  const remoteTyped = !same(savingsBlock(remote), savingsBlock(base ?? local));
  let block: { balance: number; balanceDate: string };
  let movements: SavingsMovement[];

  if (!localTyped && !remoteTyped) {
    block = savingsBlock(local);
    movements = mergeMovements(base?.movements ?? null, local.movements, remote.movements, ctx);
  } else {
    const bothTyped = localTyped && remoteTyped && !same(savingsBlock(local), savingsBlock(remote));
    const winner: Side = !bothTyped
      ? localTyped
        ? 'local'
        : 'remote'
      : local.balanceDate > remote.balanceDate
        ? 'local'
        : remote.balanceDate > local.balanceDate
          ? 'remote'
          : ctx.prefer;
    const [won, lost] = winner === 'local' ? [local, remote] : [remote, local];
    block = savingsBlock(won);
    // The kept balance already includes everything up to its date: only later movements still count.
    const after = (list: readonly SavingsMovement[]) => list.filter(m => m.date > won.balanceDate);
    const known = new Set([...(base?.movements ?? []), ...won.movements].map(m => m.id));
    const dropped = lost.movements.filter(m => m.date <= won.balanceDate && !known.has(m.id));
    movements = mergeMovements(
      base ? after(base.movements) : null,
      winner === 'local' ? local.movements : after(local.movements),
      winner === 'remote' ? remote.movements : after(remote.movements),
      ctx,
    );
    if (bothTyped || dropped.length > 0) {
      ctx.conflicts.push({ kind: 'savings-balance', area: 'savings', id: local.id, kept: winner });
    }
  }
  const value: SavingsAccount = { ...others.value, ...block, movements };
  return reuse(value, local, remote);
};

/* ---------- account balance and settings ---------- */

const balanceBlock = (s: BudgetState) => ({
  balance: s.settings.balance,
  balanceDate: s.settings.balanceDate,
});

interface BalancePart {
  balance: number;
  balanceDate: string;
  marks: Record<string, boolean>;
  paid: Record<string, true>;
}

function mergeBalance(
  base: BudgetState | null,
  local: BudgetState,
  remote: BudgetState,
  ctx: Context,
): BalancePart {
  const localTyped = !same(balanceBlock(local), balanceBlock(base ?? remote));
  const remoteTyped = !same(balanceBlock(remote), balanceBlock(base ?? local));

  if (!localTyped && !remoteTyped) {
    return {
      ...balanceBlock(local),
      marks: mergeMap('marks', base?.marks ?? null, local.marks, remote.marks, ctx),
      paid: mergeMap('paid', base?.paid ?? null, local.paid, remote.paid, ctx),
    };
  }
  if (localTyped && remoteTyped && same(balanceBlock(local), balanceBlock(remote))) {
    // Same balance typed on both devices: unite the ticks of both.
    return {
      ...balanceBlock(local),
      marks: mergeMap('marks', null, local.marks, remote.marks, ctx),
      paid: mergeMap('paid', null, local.paid, remote.paid, ctx),
    };
  }
  const bothTyped = localTyped && remoteTyped;
  const ls = local.settings;
  const rs = remote.settings;
  const winner: Side = !bothTyped
    ? localTyped
      ? 'local'
      : 'remote'
    : ls.balanceDate > rs.balanceDate
      ? 'local'
      : rs.balanceDate > ls.balanceDate
        ? 'remote'
        : ctx.prefer;
  const [won, lost] = winner === 'local' ? [local, remote] : [remote, local];
  // Ticks added or changed on the losing side are dropped (removals only follow deleted rules or operations).
  const lostWork =
    base !== null &&
    (Object.entries(lost.marks).some(([k, v]) => !has(base.marks, k) || base.marks[k] !== v) ||
      Object.keys(lost.paid).some(k => !has(base.paid, k)));
  if (bothTyped || lostWork) {
    ctx.conflicts.push({ kind: 'balance', area: 'settings', id: 'settings', kept: winner });
  }
  return { ...balanceBlock(won), marks: won.marks, paid: won.paid };
}

function mergeSettings(
  base: BudgetState | null,
  local: BudgetState,
  remote: BudgetState,
  balance: BalancePart,
  ctx: Context,
): Settings {
  const others = mergeFields(
    base?.settings,
    local.settings,
    remote.settings,
    ctx.prefer,
    [],
    ['balance', 'balanceDate', 'lastBackupAt'],
  );
  if (others.fields.length > 0) {
    ctx.conflicts.push({
      kind: 'edit-edit',
      area: 'settings',
      id: 'settings',
      fields: others.fields,
      kept: ctx.prefer,
    });
  }
  // The most recent backup date is the right one, whichever device made it.
  const dates = [local.settings.lastBackupAt, remote.settings.lastBackupAt].filter(
    (d): d is string => d !== null,
  );
  const value: Settings = {
    ...others.value,
    balance: balance.balance,
    balanceDate: balance.balanceDate,
    lastBackupAt: dates.length > 0 ? dates.reduce((a, b) => (b > a ? b : a)) : null,
  };
  return reuse(value, local.settings, remote.settings);
}

/* ---------- references ---------- */

/**
 * Where the side that deleted a category moved its elements (the replacement chosen in `deleteCategory`),
 * when that is unambiguous: every base expense of that category, still present on the deleting side, now
 * points to one same category that the merge kept.
 */
function categoryReplacements(
  base: BudgetState | null,
  local: BudgetState,
  remote: BudgetState,
  categoryIds: ReadonlySet<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  if (base === null) return out;
  for (const category of base.categories) {
    if (categoryIds.has(category.id)) continue;
    const targets = new Set<string | null>();
    for (const side of [local, remote]) {
      if (side.categories.some(c => c.id === category.id)) continue; // not deleted on this side
      const collect = (before: readonly (Rule | Tx)[], after: readonly (Rule | Tx)[]) => {
        const now = new Map(after.map(item => [item.id, item]));
        for (const item of before) {
          const moved = now.get(item.id);
          if (item.kind === 'exp' && item.categoryId === category.id && moved) {
            targets.add(moved.categoryId);
          }
        }
      };
      collect(base.rules, side.rules);
      collect(base.txs, side.txs);
    }
    const [target] = [...targets];
    if (targets.size === 1 && target != null && categoryIds.has(target)) {
      out.set(category.id, target);
    }
  }
  return out;
}

/**
 * A merge can bring back an element pointing to a category deleted on the other side (e.g. an operation
 * added offline): it follows the deleted category's replacement when known, otherwise loses its category.
 */
function dropMissingCategory<T extends Rule | Tx>(
  area: ConflictArea,
  list: T[],
  categoryIds: ReadonlySet<string>,
  replacements: ReadonlyMap<string, string>,
  ctx: Context,
): T[] {
  return list.map(item => {
    if (item.categoryId === null || categoryIds.has(item.categoryId)) return item;
    ctx.conflicts.push({ kind: 'reference', area, id: item.id });
    const replacement = item.kind === 'exp' ? (replacements.get(item.categoryId) ?? null) : null;
    return { ...item, categoryId: replacement };
  });
}

/** Ticks of a rule or operation that no longer exists are meaningless: drop them silently. */
function dropOrphanKeys<V>(
  record: Record<string, V>,
  ruleIds: ReadonlySet<string>,
  txIds: ReadonlySet<string>,
): Record<string, V> {
  const keep = (key: string) => {
    if (key.startsWith('t:')) return txIds.has(key.slice(2));
    const parsed = parseRuleKey(key);
    return parsed !== null && ruleIds.has(parsed.ruleId);
  };
  const keys = Object.keys(record);
  return keys.every(keep)
    ? record
    : Object.fromEntries(keys.filter(keep).map(k => [k, record[k] as V]));
}

const sameItems = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/* ---------- entry point ---------- */

/**
 * Merges `local` and `remote`, which both derive from `base` (null = no common ancestor).
 * Throws `SchemaMismatchError` when the states do not share the same schema version.
 */
export function mergeStates(
  base: BudgetState | null,
  local: BudgetState,
  remote: BudgetState,
  options: MergeOptions,
): MergeResult {
  if (
    local.schemaVersion !== remote.schemaVersion ||
    (base !== null && base.schemaVersion !== local.schemaVersion)
  ) {
    throw new SchemaMismatchError();
  }
  const ctx: Context = { prefer: options.prefer, conflicts: [] };

  const categories = mergeCollection<Category>(
    'categories',
    base?.categories ?? null,
    local.categories,
    remote.categories,
    ctx,
    plainItem('categories'),
  );
  const categoryIds = new Set(categories.map(c => c.id));
  const replacements = categoryReplacements(base, local, remote, categoryIds);
  const rules = dropMissingCategory(
    'rules',
    mergeCollection<Rule>(
      'rules',
      base?.rules ?? null,
      local.rules,
      remote.rules,
      ctx,
      plainItem('rules', [
        ['kind', 'categoryId'],
        ['every', 'anchor'],
        ['from', 'to'],
      ]),
    ),
    categoryIds,
    replacements,
    ctx,
  );
  const txs = dropMissingCategory(
    'txs',
    mergeCollection<Tx>(
      'txs',
      base?.txs ?? null,
      local.txs,
      remote.txs,
      ctx,
      plainItem('txs', [['kind', 'categoryId']]),
    ),
    categoryIds,
    replacements,
    ctx,
  );
  const savings = mergeCollection<SavingsAccount>(
    'savings',
    base?.savings ?? null,
    local.savings,
    remote.savings,
    ctx,
    mergeAccount,
  );
  const goals = mergeCollection<Goal>(
    'goals',
    base?.goals ?? null,
    local.goals,
    remote.goals,
    ctx,
    plainItem('goals'),
  );
  const balance = mergeBalance(base, local, remote, ctx);
  const settings = mergeSettings(base, local, remote, balance, ctx);

  const ruleIds = new Set(rules.map(r => r.id));
  const txIds = new Set(txs.map(t => t.id));
  const marks = reuse(dropOrphanKeys(balance.marks, ruleIds, txIds), local.marks, remote.marks);
  const paid = reuse(dropOrphanKeys(balance.paid, ruleIds, txIds), local.paid, remote.paid);

  const pickList = <T>(merged: T[], l: readonly T[], r: readonly T[]): T[] =>
    sameItems(merged, l) ? (l as T[]) : sameItems(merged, r) ? (r as T[]) : merged;
  const state: BudgetState = {
    schemaVersion: local.schemaVersion,
    rules: pickList(rules, local.rules, remote.rules),
    txs: pickList(txs, local.txs, remote.txs),
    categories: pickList(categories, local.categories, remote.categories),
    savings: pickList(savings, local.savings, remote.savings),
    goals: pickList(goals, local.goals, remote.goals),
    marks,
    paid,
    settings,
  };
  // Same content as one side: return that side itself, so that saving it writes nothing.
  const result = same(state, local) ? local : same(state, remote) ? remote : state;
  return { state: result, conflicts: ctx.conflicts };
}
