import { fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderWithProviders } from '@/test/render';
import { getAutoLockDelay, setPin } from '../../services/lockService';
import { LockSettings } from '../LockSettings';

const mockValues = new Map<string, string>();
jest.mock('@/services/secure/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockValues.get(k) ?? null,
    set: async (k: string, v: string) => void mockValues.set(k, v),
    remove: async (k: string) => void mockValues.delete(k),
    isHardwareBacked: true,
  },
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('../../services/biometrics', () => ({
  biometricKind: async () => null,
  authenticateWithBiometrics: async () => false,
}));

beforeEach(() => {
  mockValues.clear();
  jest.clearAllMocks();
});

describe('LockSettings', () => {
  it('is off without a PIN and turning it on asks for a new code', async () => {
    await renderWithProviders(<LockSettings />);
    expect(await screen.findByText(/Désactivé : Moni s’ouvre sans code/)).toBeOnTheScreen();
    const toggle = screen.getByRole('switch', { name: 'Verrouillage par code' });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Verrouiller maintenant' })).toBeNull();
    await fireEvent.press(toggle);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pin', params: { mode: 'create' } });
  });

  it('with a PIN: delay (5 min by default), lock now, and turning off asks for the code', async () => {
    await setPin('482915');
    await renderWithProviders(<LockSettings />);
    expect(await screen.findByText(/après 5 minutes hors de l’app/)).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: '5 min' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Verrouiller maintenant' })).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('radio', { name: '15 min' }));
    expect(await getAutoLockDelay()).toBe(900_000);
    expect(await screen.findByText(/après 15 minutes hors de l’app/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('switch', { name: 'Verrouillage par code' }));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pin', params: { mode: 'disable' } });
  });
});
