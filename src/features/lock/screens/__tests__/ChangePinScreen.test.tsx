import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderWithProviders } from '@/test/render';
import { hasPin, setPin } from '../../services/lockService';
import { ChangePinScreen } from '../ChangePinScreen';

const mockValues = new Map<string, string>();
const mockParams: { mode?: string } = {};
jest.mock('@/services/secure/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockValues.get(k) ?? null,
    set: async (k: string, v: string) => void mockValues.set(k, v),
    remove: async (k: string) => void mockValues.delete(k),
    isHardwareBacked: true,
  },
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => false },
  useLocalSearchParams: () => mockParams,
}));

jest.setTimeout(30_000);

async function type(pin: string) {
  for (const digit of pin) await fireEvent.press(screen.getByRole('button', { name: digit }));
}

beforeEach(() => {
  mockValues.clear();
  jest.clearAllMocks();
});

describe('PIN window', () => {
  it('turns the lock off with the current PIN, then goes back to the Security page', async () => {
    await setPin('482915');
    mockParams.mode = 'disable';
    await renderWithProviders(<ChangePinScreen />);
    expect(await screen.findByText('Désactiver le verrouillage')).toBeOnTheScreen();
    await type('000001');
    expect(await screen.findByText('Code incorrect.')).toBeOnTheScreen();
    expect(await hasPin()).toBe(true);
    await type('482915');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/security'));
    expect(await hasPin()).toBe(false);
  });

  it('"create" turns the lock on with a code entered twice', async () => {
    mockParams.mode = 'create';
    await renderWithProviders(<ChangePinScreen />);
    expect(await screen.findByText('Crée ton code')).toBeOnTheScreen();
    await type('482915');
    expect(await screen.findByText('Confirme ton code')).toBeOnTheScreen();
    await type('482915');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/security'));
    expect(await hasPin()).toBe(true);
  });
});
