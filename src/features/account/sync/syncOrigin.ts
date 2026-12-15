/**
 * Budgets written by the sync itself (the account's version merged in). The automatic sync ignores these
 * changes: they come from the server, they are not new local changes to send. PURE: no dependency.
 */
let applied: object | null = null;

/** Called by the sync right before it replaces the local budget with `state`. */
export function markAppliedBySync(state: object): void {
  applied = state;
}

/** True when `state` is the budget the sync just wrote (same object). */
export function isAppliedBySync(state: object | null): boolean {
  return state !== null && state === applied;
}
