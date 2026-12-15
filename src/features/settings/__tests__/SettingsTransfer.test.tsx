/**
 * The local QR transfer (Réglages → Mes données) is for the no-account mode only: visible when no Moni
 * account is signed in (or in builds without accounts), hidden once one is; a direct link shows why.
 * The `.moni` backup stays for everyone. Real budget store (SQLite in memory), session faked.
 */
import { screen, waitFor } from '@testing-library/react-native';
import { budgetStore } from '@/services/store/instance';
import { renderWithProviders } from '@/test/render';
import { NoAccountOnly } from '@/features/transfer/components/NoAccountOnly';
import { currentStep } from '@/features/account/services/authService';
import { SettingsScreen } from '../screens/SettingsScreen';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    router: { push: jest.fn(), back: jest.fn(), canGoBack: () => false, replace: jest.fn() },
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
  };
});
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { version: '1' } },
}));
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
jest.mock('@/services/backend/config', () => ({
  accountsEnabled: true,
  backendConfig: { supabaseUrl: 'http://fake', publishableKey: 'k', syncServerId: 's' },
}));
jest.mock('@/features/account/services/authService', () => ({ currentStep: jest.fn() }));

const step = currentStep as jest.Mock;

beforeEach(async () => {
  await budgetStore.wipe('2026-12-15');
});

describe('local QR transfer', () => {
  it('is offered when no account is signed in', async () => {
    step.mockResolvedValue({ kind: 'signed-out' });
    await renderWithProviders(<SettingsScreen />);
    expect(await screen.findByText('Envoyer vers un autre appareil')).toBeTruthy();
    expect(screen.getByText('Recevoir depuis un autre appareil')).toBeTruthy();
    expect(screen.getByText('Sauvegarder, exporter, importer')).toBeTruthy();
  });

  it('is hidden with an account signed in; the backup stays', async () => {
    step.mockResolvedValue({ kind: 'signed-in', email: 'a@moni.test', userId: 'u1' });
    await renderWithProviders(<SettingsScreen />);
    await waitFor(() => expect(step).toHaveBeenCalled());
    expect(screen.getByText('Sauvegarder, exporter, importer')).toBeTruthy();
    expect(screen.queryByText('Envoyer vers un autre appareil')).toBeNull();
    expect(screen.queryByText('Recevoir depuis un autre appareil')).toBeNull();
  });

  it('a direct link explains why instead of opening the transfer', async () => {
    step.mockResolvedValue({ kind: 'totp-required', email: 'a@moni.test' });
    await renderWithProviders(
      <NoAccountOnly title="Recevoir">
        <></>
      </NoAccountOnly>,
    );
    expect(await screen.findByText(/réservé au mode sans compte/)).toBeTruthy();
  });
});
