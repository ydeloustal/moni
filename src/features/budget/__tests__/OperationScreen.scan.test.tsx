import { fireEvent, screen } from '@testing-library/react-native';
import { act } from 'react';
import { addTx } from '@/features/budget/domain/actions';
import { budgetStore } from '@/services/store/instance';
import { renderWithProviders } from '@/test/render';
import { OperationScreen } from '../screens/OperationScreen';

const params: Record<string, string> = {};

// jest.mock calls are hoisted above the imports by babel-jest.
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => params,
}));
jest.mock('@/hooks/useToday', () => ({ useToday: () => '2026-11-25' }));
jest.mock('@/services/store/instance', () => {
  const { createBudgetStore } = jest.requireActual('@/services/store/budgetStore');
  const { createSqliteRepository } = jest.requireActual(
    '@/services/storage/sqlite/sqliteRepository',
  );
  const { nodeSqlite } = jest.requireActual('@/services/storage/__tests__/nodeSqlite');
  const db = nodeSqlite();
  return { budgetStore: createBudgetStore(createSqliteRepository(async () => db)) };
});

describe('OperationScreen pre-filled by a scan', () => {
  beforeAll(async () => {
    await budgetStore.init('2026-11-25');
    await act(async () => {
      budgetStore.commit(s =>
        addTx(
          s,
          {
            kind: 'exp',
            name: 'Carrefour',
            amount: 2340,
            categoryId: 'alimentation',
            date: '2026-11-20',
            note: '',
          },
          '2026-11-25',
        ),
      );
    });
  });

  beforeEach(() => {
    for (const k of Object.keys(params)) delete params[k];
  });

  it('fills the form, flags uncertain fields and warns about a likely duplicate', async () => {
    Object.assign(params, {
      source: 'tx',
      kind: 'exp',
      scan: '1',
      name: 'Carrefour',
      amount: '23,40',
      date: '2026-11-21',
      categoryId: 'alimentation',
      check: 'date',
    });
    await renderWithProviders(<OperationScreen />);
    expect(screen.getByText('Vérifier le ticket')).toBeOnTheScreen();
    expect(screen.getByTestId('operation-name').props.value).toBe('Carrefour');
    expect(screen.getByTestId('operation-amount').props.value).toBe('23,40');
    expect(screen.getByDisplayValue('21/11/2026')).toBeOnTheScreen();
    expect(screen.getByText(/la date est incertain/)).toBeOnTheScreen();
    expect(screen.getByText('Déjà saisi ?')).toBeOnTheScreen();
    expect(screen.queryByTestId('operation-scan')).toBeNull();
  });

  it('asks to pick the amount when the receipt is ambiguous, and shows where it was read', async () => {
    Object.assign(params, {
      source: 'tx',
      kind: 'exp',
      scan: '1',
      name: 'Lidl',
      amount: '',
      date: '2026-11-24',
      check: 'amount',
      hints: JSON.stringify({
        amounts: [
          { value: 3240, label: 'Total', source: 'TOTAL 32,40' },
          { value: 2340, label: 'Total', source: 'TOTAL 23,40' },
        ],
        dates: [{ value: '2026-11-24', label: 'Date du ticket', source: '24/11/2026 10:02' }],
        amountSure: false,
        dateSure: true,
      }),
    });
    await renderWithProviders(<OperationScreen />);
    expect(screen.getByTestId('operation-amount').props.value).toBe('');
    expect(screen.getByText(/Plusieurs montants sont possibles/)).toBeOnTheScreen();
    expect(screen.getByText('Montants trouvés sur le ticket')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('scan-amounts-1'));
    expect(screen.getByTestId('operation-amount').props.value).toBe('23,40');
    expect(screen.getByText('Total, lu sur « TOTAL 23,40 »')).toBeOnTheScreen();
    // A single sure date is not offered as a choice, only its source is shown.
    expect(screen.queryByText('Dates trouvées sur le ticket')).toBeNull();
    expect(screen.getByText('Date du ticket, lu sur « 24/11/2026 10:02 »')).toBeOnTheScreen();
    expect(screen.getByTestId('operation-rescan')).toBeOnTheScreen();
  });

  it('offers the scanner on a blank new operation', async () => {
    Object.assign(params, { source: 'tx' });
    await renderWithProviders(<OperationScreen />);
    expect(screen.getByTestId('operation-scan')).toBeOnTheScreen();
    expect(screen.queryByText('Déjà saisi ?')).toBeNull();
  });
});
