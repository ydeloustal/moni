/**
 * Putting back a safety copy (a budget kept before « Remplacer »), from Réglages → Mes données. No network.
 *
 * - Device linked to a Moni account: the copy is ADDED to the current budget (merge without a common base:
 *   union, the account's version wins where both differ). Nothing is deleted from the account; the change is
 *   then synced like any other, to every device.
 * - Device not linked: the copy replaces the local budget (the user confirmed it).
 */
import { mergeStates } from '@/features/sync/domain/merge';
import { budgetStore, repository } from '@/services/store/instance';
import type { BudgetState } from '@/types/domain';
import { deviceSyncStore } from './deviceSyncStore';

/** True when this device takes part in a Moni account's sync. */
export async function isLinkedToAccount(): Promise<boolean> {
  return (await deviceSyncStore(repository).loadDevice()) !== null;
}

/** The current budget with everything the copy holds added (nothing removed). PURE. */
export function addCopyTo(current: BudgetState, copy: BudgetState): BudgetState {
  return mergeStates(null, current, copy, { prefer: 'local' }).state;
}

export async function restoreSafetyCopy(copy: BudgetState): Promise<'added' | 'replaced'> {
  await budgetStore.flush();
  const current = budgetStore.getSnapshot().state;
  if (current && (await isLinkedToAccount())) {
    await budgetStore.replaceAll(addCopyTo(current, copy));
    return 'added';
  }
  await budgetStore.replaceAll(copy);
  return 'replaced';
}
