/**
 * The account screen walks through sign-in, the second factor and the sync, with the network services
 * replaced by fakes (no Supabase, no Google, no server).
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderWithProviders } from '@/test/render';
import { MoniAccountScreen } from '../screens/MoniAccountScreen';
import * as auth from '../services/authService';
import * as sync from '../services/syncService';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@/features/transfer/components/QrScanner', () => ({ QrScanner: () => null }));
jest.mock('@/services/backend/config', () => ({
  accountsEnabled: true,
  backendConfig: {
    supabaseUrl: 'http://fake',
    publishableKey: 'k',
    googleWebClientId: '',
    syncServerId: 's',
  },
}));
jest.mock('../services/authService', () => ({
  AuthError: class AuthError extends Error {},
  googleSignInAvailable: () => false,
  currentStep: jest.fn(),
  signIn: jest.fn(),
  signUp: jest.fn(),
  verifyTotp: jest.fn(),
  startTotpSetup: jest.fn(),
  finishTotpSetup: jest.fn(),
  signOut: jest.fn(),
  confirmEmail: jest.fn(),
  resendConfirmation: jest.fn(),
  requestPasswordReset: jest.fn(),
  resetPassword: jest.fn(),
}));
jest.mock('../services/syncService', () => ({
  syncStatus: jest.fn(),
  enableSync: jest.fn(),
  syncNow: jest.fn(),
  restoreWithCode: jest.fn(),
  createPairingOffer: jest.fn(),
  completePairing: jest.fn(),
  approvePairing: jest.fn(),
  deleteAccount: jest.fn(),
}));

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;

beforeEach(() => jest.clearAllMocks());

describe('Moni account screen', () => {
  it('signs in, asks the authenticator code, then offers to activate the sync', async () => {
    mocked(auth.currentStep).mockResolvedValue({ kind: 'signed-out' });
    mocked(auth.signIn).mockResolvedValue({ kind: 'totp-required', email: 'a@moni.test' });
    mocked(auth.verifyTotp).mockResolvedValue({
      kind: 'signed-in',
      email: 'a@moni.test',
      userId: 'u1',
    });
    mocked(sync.syncStatus).mockResolvedValue({ linked: false, accountOnServer: false });
    mocked(sync.enableSync).mockResolvedValue({ recoveryCode: 'ABCDEFGHIJKL' });

    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Adresse e-mail'), 'a@moni.test');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'Fictif-2026');
    await fireEvent.press(screen.getByTestId('account-submit'));
    expect(auth.signIn).toHaveBeenCalledWith('a@moni.test', 'Fictif-2026');

    await fireEvent.changeText(
      await screen.findByLabelText('Code à 6 chiffres de l’application'),
      '123456',
    );
    await fireEvent.press(screen.getByTestId('totp-verify'));
    expect(auth.verifyTotp).toHaveBeenCalledWith('123456');

    await fireEvent.press(await screen.findByTestId('sync-enable'));
    await waitFor(() =>
      expect(screen.getByTestId('recovery-code')).toHaveTextContent('ABCD EFGH IJKL'),
    );
    expect(screen.getByRole('button', { name: 'Terminé' })).toBeDisabled();
  });

  it('refuses a weak password at sign-up without calling the server', async () => {
    mocked(auth.currentStep).mockResolvedValue({ kind: 'signed-out' });
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Créer un compte' }));
    await fireEvent.changeText(screen.getByLabelText('Adresse e-mail'), 'a@moni.test');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'court');
    await fireEvent.press(screen.getByTestId('account-submit'));
    expect(
      await screen.findByText('10 caractères au moins, avec majuscules, minuscules et chiffres.'),
    ).toBeTruthy();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it('offers the recovery code or another device when the account exists elsewhere', async () => {
    mocked(auth.currentStep).mockResolvedValue({
      kind: 'signed-in',
      email: 'a@moni.test',
      userId: 'u1',
    });
    mocked(sync.syncStatus).mockResolvedValue({ linked: false, accountOnServer: true });
    mocked(sync.restoreWithCode).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'J’ai mon code de secours' }));
    await fireEvent.changeText(screen.getByLabelText('Code de secours'), 'CODE');
    await fireEvent.press(screen.getByTestId('sync-restore'));
    expect(sync.restoreWithCode).toHaveBeenCalledWith('CODE');
  });
});
