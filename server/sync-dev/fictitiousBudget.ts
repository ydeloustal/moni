/**
 * FICTITIOUS budget for the sync prototype: every name ends with "(fictif)" so that it can never be mistaken
 * for real data, and so that tests can check the server never stores it in clear.
 */
import { sanitizeState } from '@/features/backup/domain/sanitize';
import { emptyState } from '@/features/budget/domain/state';
import type { BudgetState, Rule, Tx } from '@/types/domain';
import type { Day } from '@/utils/dates';

export const FICTITIOUS_MARKER = '(fictif)';

const rule = (r: Pick<Rule, 'id' | 'kind' | 'name' | 'amount' | 'categoryId' | 'day'>): Rule => ({
  every: 1,
  anchor: '2026-01',
  from: null,
  to: null,
  note: '',
  active: true,
  subscription: false,
  ...r,
});

export const fictitiousTx = (id: string, name: string, amount: number, date: Day): Tx => ({
  id,
  kind: 'exp',
  name: `${name} ${FICTITIOUS_MARKER}`,
  amount,
  categoryId: 'loisirs',
  date,
  note: `Note personnelle ${FICTITIOUS_MARKER}`,
});

export function fictitiousBudget(today: Day): BudgetState {
  const base = emptyState(today);
  return sanitizeState(
    {
      ...base,
      rules: [
        rule({
          id: 'f-salaire',
          kind: 'inc',
          name: `Salaire ${FICTITIOUS_MARKER}`,
          amount: 210000,
          categoryId: null,
          day: 28,
        }),
        rule({
          id: 'f-loyer',
          kind: 'exp',
          name: `Loyer ${FICTITIOUS_MARKER}`,
          amount: 72000,
          categoryId: 'logement',
          day: 5,
        }),
        rule({
          id: 'f-box',
          kind: 'exp',
          name: `Box internet ${FICTITIOUS_MARKER}`,
          amount: 2999,
          categoryId: 'abonnements',
          day: 12,
        }),
      ],
      txs: [fictitiousTx('f-courses', 'Courses', 6420, today)],
      settings: { ...base.settings, balance: 123456, balanceDate: today },
    },
    today,
  );
}
