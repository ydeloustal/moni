/**
 * Réglages → Mes données: every budget kept before a « Remplacer » is listed (date, origin), can be put
 * back after a confirmation or deleted; the list is reloaded when the screen comes back into view; a failure
 * is shown. Real storage (SQLite in memory) and real budget store.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { deviceSyncStore } from '@/features/account/services/deviceSyncStore';
import { listSafetyCopies, saveSafetyCopy } from '@/services/storage/persistence';
import { budgetStore, repository } from '@/services/store/instance';
import { state, tx } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { SafetyCopyRow } from '../components/SafetyCopyRow';

/** Screen focus, as expo-router reports it: the effect runs at mount and at each `focus()`. */
const mockFocus = new Set<() => void | (() => void)>();
const focus = () => act(() => mockFocus.forEach(effect => effect()));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), back: jest.fn() },
    useFocusEffect: (effect: () => void | (() => void)) =>
      useEffect(() => {
        mockFocus.add(effect);
        const cleanup = effect();
        return () => {
          mockFocus.delete(effect);
          if (typeof cleanup === 'function') cleanup();
        };
      }, [effect]),
  };
});
jest.mock('@/services/secure/secureStorage', () => {
  const values = new Map<string, string>();
  return {
    secureStorage: {
      get: async (k: string) => values.get(k) ?? null,
      set: async (k: string, v: string) => void values.set(k, v),
      remove: async (k: string) => void values.delete(k),
    },
  };
});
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
const first = state({ txs: [tx({ id: 'first-1', amount: 1200, date: '2026-12-01' })] });
const second = state({ txs: [tx({ id: 'second-1', amount: 300, date: '2026-12-02' })] });
const txIds = () => budgetStore.getSnapshot().state?.txs.map(t => t.id) ?? [];

beforeEach(async () => {
  await budgetStore.wipe(TODAY);
  mockFocus.clear();
});
afterEach(() => jest.restoreAllMocks());

describe('safety copies in the settings', () => {
  it('shows nothing without a copy, then the new copy when the screen comes back into view', async () => {
    await renderWithProviders(<SafetyCopyRow />);
    await waitFor(() => expect(screen.queryByText(/Copie du/)).toBeNull());
    await saveSafetyCopy(repository, first, null);
    await focus();
    expect(await screen.findByText('Budget créé sans compte')).toBeTruthy();
  });

  it('lists every copy; restores one (device not linked: replaces) and deletes another', async () => {
    const firstId = await saveSafetyCopy(repository, first, null);
    const secondId = await saveSafetyCopy(repository, second, 'alice');
    await renderWithProviders(<SafetyCopyRow />);
    expect(await screen.findByText('Budget lié à un compte Moni')).toBeTruthy();
    expect(screen.getByText('Budget créé sans compte')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`safety-restore-${firstId}`));
    expect(await screen.findByText('Restaurer ce budget ?')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-accept'));
    await waitFor(() => expect(txIds()).toEqual(['first-1']));
    expect(await screen.findByText('Budget restauré.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`safety-delete-${secondId}`));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(screen.queryByText('Budget lié à un compte Moni')).toBeNull());
    expect((await listSafetyCopies(repository, TODAY)).map(c => c.id)).toEqual([firstId]);
  });

  it('on a device linked to an account: « add to my budget », nothing removed', async () => {
    await budgetStore.init(TODAY);
    budgetStore.commit(s => ({ ...s, txs: [tx({ id: 'account-1', amount: 9, date: TODAY })] }));
    await budgetStore.flush();
    const store = deviceSyncStore(repository);
    await store.claim('alice');
    await store.saveDevice({
      accountId: new Uint8Array(16).fill(1),
      record: {
        deviceId: new Uint8Array(16).fill(2),
        signPublic: new Uint8Array(32).fill(3),
        kemPublic: new Uint8Array(32).fill(4),
        maxFormat: 1,
      },
      secrets: {
        deviceId: new Uint8Array(16).fill(2),
        signSecret: new Uint8Array(32).fill(5),
        kemSecret: new Uint8Array(32).fill(6),
      },
      log: [new Uint8Array(8)],
      dataKeys: { 1: new Uint8Array(32).fill(7) },
      synced: null,
    });
    const id = await saveSafetyCopy(repository, first, null);
    await renderWithProviders(<SafetyCopyRow />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Ajouter à mon budget' }));
    expect(await screen.findByText('Ajouter cette copie à ton budget ?')).toBeTruthy();
    expect(screen.getByText(/sur tous tes appareils/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('confirm-accept'));
    await waitFor(() => expect(txIds().sort()).toEqual(['account-1', 'first-1']));
    expect(await screen.findByText('Copie ajoutée à ton budget.')).toBeTruthy();
    expect((await listSafetyCopies(repository, TODAY)).map(c => c.id)).toContain(id);
    await store.forget();
  });

  it('shows a failure to restore or delete instead of failing silently', async () => {
    const id = await saveSafetyCopy(repository, first, null);
    jest.spyOn(budgetStore, 'replaceAll').mockRejectedValueOnce(new Error('disk full'));
    jest.spyOn(repository, 'deleteSafetyCopy').mockRejectedValueOnce(new Error('disk full'));
    await renderWithProviders(<SafetyCopyRow />);

    await fireEvent.press(await screen.findByTestId(`safety-restore-${id}`));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    expect(await screen.findByText('La restauration a échoué. Réessaie.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`safety-delete-${id}`));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    expect(await screen.findByText('La suppression a échoué. Réessaie.')).toBeTruthy();
    expect((await listSafetyCopies(repository, TODAY)).map(c => c.id)).toContain(id);
  });
});
