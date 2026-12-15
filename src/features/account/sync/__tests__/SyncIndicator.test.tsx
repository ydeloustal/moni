/** The sync indicator: short words for each state, nothing without an account. */
import { act, screen } from '@testing-library/react-native';
import { renderWithProviders } from '@/test/render';
import { SyncIndicator, SyncIndicatorView } from '../../components/SyncIndicator';
import { accountSyncState } from '../accountSync';
import { IDLE, type SyncState } from '../syncState';

jest.mock('@/services/backend/config', () => ({ accountsEnabled: true, backendConfig: null }));

afterEach(async () => {
  await act(async () => accountSyncState.set(IDLE));
});

describe('SyncIndicator', () => {
  it.each<[SyncState, string]>([
    [{ kind: 'synced', at: 0 }, 'À jour'],
    [{ kind: 'syncing' }, 'Synchronisation…'],
    [{ kind: 'pending', offline: true, retryAt: null }, 'Hors ligne : en attente'],
    [{ kind: 'pending', offline: false, retryAt: null }, 'En attente'],
    [{ kind: 'error', error: 'revoked' }, 'Problème de synchronisation'],
  ])('%j → « %s »', async (state, label) => {
    await renderWithProviders(<SyncIndicatorView state={state} />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`^Synchronisation : ${label}`))).toBeTruthy();
  });

  it('explains the problem when detailed', async () => {
    await renderWithProviders(
      <SyncIndicatorView state={{ kind: 'error', error: 'revoked' }} detailed />,
    );
    expect(screen.getByText(/retiré de ton compte Moni/)).toBeTruthy();
  });

  it('shows nothing without an account, then follows the sync state', async () => {
    await renderWithProviders(<SyncIndicator />);
    expect(screen.queryByLabelText(/^Synchronisation/)).toBeNull();
    await act(async () => accountSyncState.set({ kind: 'syncing' }));
    expect(screen.getByText('Synchronisation…')).toBeTruthy();
    await act(async () => accountSyncState.set({ kind: 'synced', at: 1 }));
    expect(screen.getByText('À jour')).toBeTruthy();
  });
});
