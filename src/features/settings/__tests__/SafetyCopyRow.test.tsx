/**
 * Réglages → Mes données: the budget kept before a « Remplacer » can be restored (after a confirmation) or
 * deleted. Real storage (SQLite in memory) and real budget store.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { readSafetyCopy, saveSafetyCopy } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import { state, tx } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { SafetyCopyRow } from '../components/SafetyCopyRow';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@/services/store/instance', () => {
  const { createSqliteRepository } = jest.requireActual(
    '@/services/storage/sqlite/sqliteRepository',
  );
  const { nodeSqlite } = jest.requireActual('@/services/storage/__tests__/nodeSqlite');
  const { createBudgetStore } = jest.requireActual('@/services/store/budgetStore');
  const db = nodeSqlite();
  const repo = createSqliteRepository(async () => db);
  return { repository: repo, budgetStore: createBudgetStore(repo) };
});

const TODAY = '2026-12-15';
const kept = state({ txs: [tx({ id: 'kept-1', amount: 1200, date: '2026-12-01' })] });

describe('safety copy in the settings', () => {
  it('shows nothing without a copy', async () => {
    await renderWithProviders(<SafetyCopyRow />);
    await waitFor(() => expect(screen.queryByText(/Restaurer le budget/)).toBeNull());
  });

  it('restores the copy after a confirmation, then can delete it', async () => {
    await budgetStore.init(TODAY);
    await repository.open();
    await saveSafetyCopy(repository, kept);
    await renderWithProviders(<SafetyCopyRow />);

    await fireEvent.press(await screen.findByText('Restaurer le budget d’avant le remplacement'));
    expect(await screen.findByText('Restaurer ce budget ?')).toBeTruthy();
    expect(budgetStore.getSnapshot().state?.txs).toEqual([]);
    await fireEvent.press(screen.getByTestId('confirm-accept'));
    await waitFor(() =>
      expect(budgetStore.getSnapshot().state?.txs.map(t => t.id)).toEqual(['kept-1']),
    );
    expect(await screen.findByText('Budget restauré.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Supprimer la copie' }));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(screen.queryByText(/Restaurer le budget/)).toBeNull());
    expect(await readSafetyCopy(repository, TODAY)).toBeNull();
  });
});
