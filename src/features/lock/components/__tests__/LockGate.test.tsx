/**
 * The lock gate: optional lock, existing PIN kept, automatic lock delay, "lock now", and the web reload that
 * keeps the tab unlocked (sessionStorage is simulated: React Native has none).
 */
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { renderWithProviders } from '@/test/render';
import { createPinRecord } from '../../domain/pin';
import { lockNow, setAutoLockDelay, setPin } from '../../services/lockService';
import { LockGate } from '../LockGate';

const mockValues = new Map<string, string>();
jest.mock('@/services/secure/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockValues.get(k) ?? null,
    set: async (k: string, v: string) => void mockValues.set(k, v),
    remove: async (k: string) => void mockValues.delete(k),
    isHardwareBacked: true,
  },
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => false },
}));
jest.mock('../../services/biometrics', () => ({
  biometricKind: async () => null,
  authenticateWithBiometrics: async () => false,
}));
jest.mock('@/services/store/instance', () => ({ budgetStore: { wipe: jest.fn() } }));

jest.setTimeout(30_000);

class FakeSessionStorage {
  private items = new Map<string, string>();
  getItem = (k: string) => this.items.get(k) ?? null;
  setItem = (k: string, v: string) => void this.items.set(k, String(v));
  removeItem = (k: string) => void this.items.delete(k);
  clear = () => this.items.clear();
}

let appStateListener: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  mockValues.clear();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = new FakeSessionStorage();
  appStateListener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (s: AppStateStatus) => void;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

const app = <Text>Données du budget</Text>;
const LOCKED = 'Moni est verrouillé';

async function storePin(pin = '482915') {
  // Same record as setPin, written directly: an installation made before this version.
  const record = await createPinRecord(pin, n => new Uint8Array(n).fill(7));
  mockValues.set('moni.lock.pin.v1', JSON.stringify(record));
}

describe('LockGate', () => {
  it('opens directly when no PIN is set: the lock is optional', async () => {
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText('Données du budget')).toBeOnTheScreen();
    expect(screen.queryByText(LOCKED)).toBeNull();
    expect(screen.queryByText('Crée ton code')).toBeNull();
  });

  it('keeps an existing PIN: a cold start is locked, nothing of the budget is rendered', async () => {
    await storePin();
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText(LOCKED)).toBeOnTheScreen();
    expect(screen.queryByText('Données du budget')).toBeNull();
    expect(mockValues.get('moni.lock.pin.v1')).toBeDefined();
  });

  it('web: a reload within the delay stays unlocked, without the PIN in sessionStorage', async () => {
    await storePin();
    sessionStorage.setItem(
      'moni.lock.session.v1',
      JSON.stringify({ v: 1, until: Date.now() + 60_000 }),
    );
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText('Données du budget')).toBeOnTheScreen();
    const stored = sessionStorage.getItem('moni.lock.session.v1') ?? '';
    expect(Object.keys(JSON.parse(stored))).toEqual(['v', 'until']);
    expect(stored).not.toContain(JSON.parse(mockValues.get('moni.lock.pin.v1') ?? '{}').hash);
  });

  it('web: an expired session (or a closed tab) asks for the PIN again', async () => {
    await storePin();
    sessionStorage.setItem('moni.lock.session.v1', JSON.stringify({ v: 1, until: Date.now() - 1 }));
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText(LOCKED)).toBeOnTheScreen();
    // Locking forgets the session: another reload stays locked.
    expect(sessionStorage.getItem('moni.lock.session.v1')).toBeNull();
  });

  it('locks again after the chosen delay in the background, not before', async () => {
    await storePin();
    await setAutoLockDelay(60_000);
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    sessionStorage.setItem('moni.lock.session.v1', JSON.stringify({ v: 1, until: 1_060_000 }));
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText('Données du budget')).toBeOnTheScreen();

    // 30 s away: still open.
    await act(async () => appStateListener?.('background'));
    now.mockReturnValue(1_030_000);
    await act(async () => appStateListener?.('active'));
    expect(screen.getByText('Données du budget')).toBeOnTheScreen();

    // 1 min away: locked.
    await act(async () => appStateListener?.('background'));
    now.mockReturnValue(1_090_000);
    await act(async () => appStateListener?.('active'));
    expect(await screen.findByText(LOCKED)).toBeOnTheScreen();
  });

  it('locks on "Verrouiller maintenant", and never without a PIN', async () => {
    await renderWithProviders(<LockGate>{app}</LockGate>);
    expect(await screen.findByText('Données du budget')).toBeOnTheScreen();
    await act(async () => lockNow());
    expect(screen.getByText('Données du budget')).toBeOnTheScreen();

    // Turning the lock on while the app is open keeps it open, then "lock now" locks it.
    await act(async () => setPin('482915'));
    await waitFor(() => expect(sessionStorage.getItem('moni.lock.session.v1')).not.toBeNull());
    await act(async () => lockNow());
    expect(await screen.findByText(LOCKED)).toBeOnTheScreen();
    expect(sessionStorage.getItem('moni.lock.session.v1')).toBeNull();
  });
});
