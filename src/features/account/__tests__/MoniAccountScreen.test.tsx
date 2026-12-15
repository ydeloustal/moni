/**
 * The account screen walks through sign-in, the optional second factor and the automatic sync set-up,
 * with the network services replaced by fakes (no Supabase, no Google, no server).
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
  ReauthenticationNeeded: class ReauthenticationNeeded extends Error {},
  googleSignInAvailable: () => false,
  strongEnough: (p: string) => p.length >= 10 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p),
  currentStep: jest.fn(),
  signIn: jest.fn(),
  signUp: jest.fn(),
  verifyTotp: jest.fn(),
  recoverTwoFactor: jest.fn(),
  unlockWithPassword: jest.fn(),
  signOut: jest.fn(),
  confirmEmail: jest.fn(),
  resendConfirmation: jest.fn(),
  requestPasswordReset: jest.fn(),
  resetPassword: jest.fn(),
}));
jest.mock('../services/syncService', () => ({
  setUpSync: jest.fn(),
  syncStatus: jest.fn(),
  restoreWithCode: jest.fn(),
  joinWithPassword: jest.fn(),
  requestDevice: jest.fn(),
  checkDeviceRequest: jest.fn(),
  cancelDeviceRequest: jest.fn(),
  incomingDeviceRequests: jest.fn(),
  approveDeviceRequest: jest.fn(),
  declineDeviceRequest: jest.fn(),
  createPairingOffer: jest.fn(),
  completePairing: jest.fn(),
  approvePairing: jest.fn(),
  deleteAccount: jest.fn(),
  signOutAndForget: jest.fn(),
  isLastDevice: jest.fn(),
}));

const mockKit = { noted: true };
jest.mock('../services/kitReminder', () => ({
  isKitNoted: async () => mockKit.noted,
  markKitNoted: async (noted: boolean) => void (mockKit.noted = noted),
}));

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;
const signedIn = { kind: 'signed-in', email: 'a@moni.test', userId: 'u1', passwordAccount: true };

beforeEach(() => {
  jest.clearAllMocks();
  mocked(sync.incomingDeviceRequests).mockResolvedValue([]);
  mocked(sync.syncStatus).mockResolvedValue({ linked: true, devices: 1 });
});

describe('Moni account screen', () => {
  it('reminds a Google account to note its kit until confirmed, without blocking (M3)', async () => {
    mockKit.noted = false;
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready', recoveryCode: 'ABCD-EFGH-IJKL' });
    await renderWithProviders(<MoniAccountScreen />);
    // Creation: the kit is shown above the panel, which stays usable.
    expect(await screen.findByTestId('recovery-code')).toBeTruthy();
    expect(screen.getByText('Synchronisation activée')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recovery-code-done'));
    expect(mockKit.noted).toBe(true);
    expect(screen.queryByText('Note ton kit de secours')).toBeNull();
  });

  it('keeps reminding while the kit is not confirmed', async () => {
    mockKit.noted = false;
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    await renderWithProviders(<MoniAccountScreen />);
    expect(await screen.findByText('Note ton kit de secours')).toBeTruthy();
    mockKit.noted = true;
  });

  it('signs in without second factor and sets up the sync on its own', async () => {
    mocked(auth.currentStep).mockResolvedValue({ kind: 'signed-out' });
    mocked(auth.signIn).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready', recoveryCode: 'ABCD-EFGH-IJKL' });

    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Adresse e-mail'), 'a@moni.test');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'Fictif-2026');
    await fireEvent.press(screen.getByTestId('account-submit'));
    expect(auth.signIn).toHaveBeenCalledWith('a@moni.test', 'Fictif-2026');

    // First device: no "activate" step, the recovery code is shown once with a simple button.
    await waitFor(() =>
      expect(screen.getByTestId('recovery-code')).toHaveTextContent('ABCD EFGH IJKL'),
    );
    expect(sync.setUpSync).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('recovery-code-done'));
    expect(await screen.findByText('Synchronisation activée')).toBeTruthy();
    expect(screen.queryByText('Synchroniser maintenant')).toBeNull();
  });

  it('asks the authenticator code only when 2FA is on, and accepts a recovery code', async () => {
    mocked(auth.currentStep).mockResolvedValue({ kind: 'signed-out' });
    mocked(auth.signIn).mockResolvedValue({ kind: 'totp-required', email: 'a@moni.test' });
    mocked(auth.recoverTwoFactor).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });

    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Adresse e-mail'), 'a@moni.test');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'Fictif-2026');
    await fireEvent.press(screen.getByTestId('account-submit'));
    expect(await screen.findByLabelText('Code à 6 chiffres de l’application')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'J’ai perdu mon téléphone' }));
    await fireEvent.changeText(
      screen.getByLabelText('Code de récupération'),
      'ABCD-EFGH-JKMN-PQRS',
    );
    await fireEvent.press(screen.getByTestId('totp-recover'));
    expect(auth.recoverTwoFactor).toHaveBeenCalledWith('ABCD-EFGH-JKMN-PQRS');
    expect(await screen.findByText('Synchronisation activée')).toBeTruthy();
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

  it('on a new device of a Google account, the recovery kit comes first; another device is the last resort', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.setUpSync)
      .mockResolvedValueOnce({ kind: 'needs-device', passwordAccount: false, passwordKnown: false })
      .mockResolvedValue({ kind: 'ready' });
    mocked(sync.requestDevice).mockResolvedValue(undefined);
    mocked(sync.checkDeviceRequest)
      .mockResolvedValueOnce({ state: 'confirm', code: '123456' })
      .mockResolvedValue({ state: 'paired' });

    await renderWithProviders(<MoniAccountScreen />);
    expect(await screen.findByTestId('join-code')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Saisir mon mot de passe' })).toBeNull();
    // No approval nor QR code on the first screen.
    expect(screen.queryByTestId('join-request')).toBeNull();
    expect(screen.queryByText(/QR/)).toBeNull();
    await fireEvent.press(screen.getByTestId('join-help'));
    await fireEvent.press(await screen.findByTestId('join-request'));
    await waitFor(() => expect(screen.getByTestId('request-code')).toHaveTextContent('123 456'));
    expect(sync.requestDevice).toHaveBeenCalled();
  });

  it('restores with the recovery code when the account exists elsewhere', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync)
      .mockResolvedValueOnce({ kind: 'needs-device', passwordAccount: true, passwordKnown: true })
      .mockResolvedValue({ kind: 'ready' });
    mocked(sync.restoreWithCode).mockResolvedValue({});
    await renderWithProviders(<MoniAccountScreen />);
    await screen.findByRole('button', { name: 'Saisir mon mot de passe' });
    expect(screen.queryByTestId('join-request')).toBeNull();
    await fireEvent.press(await screen.findByRole('button', { name: 'J’ai mon kit de secours' }));
    await fireEvent.changeText(
      screen.getByLabelText('Code de secours (dans ton kit de secours)'),
      'CODE',
    );
    await fireEvent.press(screen.getByTestId('sync-restore'));
    expect(sync.restoreWithCode).toHaveBeenCalledWith('CODE');
    expect(await screen.findByText('Synchronisation activée')).toBeTruthy();
    // The account screens offer no QR pairing any more.
    expect(screen.queryByText(/QR/)).toBeNull();
  });

  it('shows a request from a new device with its code, and approves it', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    mocked(sync.incomingDeviceRequests).mockResolvedValue([
      { id: 'r1', deviceId: 'd', code: '654321', createdAt: 0 },
    ]);
    mocked(sync.approveDeviceRequest).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await waitFor(() => expect(screen.getByTestId('incoming-code')).toHaveTextContent('654 321'));
    await fireEvent.press(screen.getByTestId('incoming-approve'));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(sync.approveDeviceRequest).toHaveBeenCalledWith('r1'));
  });

  it('signs out: this device leaves the sync, the budget stays', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    mocked(sync.signOutAndForget).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByTestId('account-sign-out'));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(sync.signOutAndForget).toHaveBeenCalled());
    expect(await screen.findByLabelText('Adresse e-mail')).toBeTruthy();
  });

  it('asks what to do with another user’s budget, and sends nothing before the answer', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync)
      .mockResolvedValueOnce({ kind: 'needs-choice', reason: 'other-user', accountExists: true })
      .mockResolvedValue({ kind: 'ready' });
    await renderWithProviders(<MoniAccountScreen />);
    expect(await screen.findByText('Quel budget garder ?')).toBeTruthy();
    expect(sync.setUpSync).toHaveBeenCalledTimes(1);
    expect(sync.setUpSync).toHaveBeenLastCalledWith(undefined);
    expect(
      screen.getByRole('button', { name: 'Remplacer par le budget de mon compte' }),
    ).toBeTruthy();

    await fireEvent.press(screen.getByTestId('budget-choice-merge'));
    await waitFor(() => expect(sync.setUpSync).toHaveBeenLastCalledWith('merge'));
    expect(await screen.findByText('Synchronisation activée')).toBeTruthy();
  });

  it('"Remplacer" passes the choice; "Annuler" signs out without sending anything', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({
      kind: 'needs-choice',
      reason: 'unknown-owner',
      accountExists: true,
    });
    mocked(sync.signOutAndForget).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByTestId('budget-choice-replace'));
    await waitFor(() => expect(sync.setUpSync).toHaveBeenLastCalledWith('replace'));

    await fireEvent.press(await screen.findByTestId('budget-choice-cancel'));
    await waitFor(() => expect(sync.signOutAndForget).toHaveBeenCalled());
    expect(await screen.findByLabelText('Adresse e-mail')).toBeTruthy();
    expect(sync.setUpSync).not.toHaveBeenCalledWith('merge');
  });

  it('a budget with no owner and no account yet: « use it for my account » in one tap', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync)
      .mockResolvedValueOnce({
        kind: 'needs-choice',
        reason: 'unknown-owner',
        accountExists: false,
      })
      .mockResolvedValue({ kind: 'ready' });
    await renderWithProviders(<MoniAccountScreen />);
    expect(await screen.findByText(/veux-tu l’utiliser pour ton compte/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Commencer avec un budget vide' })).toBeTruthy();
    expect(screen.getByText(/Réglages → Mes données/)).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', { name: 'Utiliser ce budget pour mon compte' }),
    );
    await waitFor(() => expect(sync.setUpSync).toHaveBeenLastCalledWith('merge'));
    expect(await screen.findByText('Synchronisation activée')).toBeTruthy();
  });

  it('warns before signing out the last device of a Google account', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    mocked(sync.isLastDevice).mockResolvedValue(true);
    mocked(sync.signOutAndForget).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByTestId('account-sign-out'));
    expect(await screen.findByText('Dernier appareil de ton compte')).toBeTruthy();
    expect(screen.getByText(/récupérables qu’avec ton code de secours/)).toBeTruthy();
    expect(screen.getByText(/perdues pour de bon/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Annuler' }));
    expect(sync.signOutAndForget).not.toHaveBeenCalled();
  });

  it('keeps the usual sign-out message when other devices remain', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    mocked(sync.isLastDevice).mockResolvedValue(false);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByTestId('account-sign-out'));
    expect(await screen.findByText('Se déconnecter ?')).toBeTruthy();
  });

  it('asks the password again before deleting an email account', async () => {
    mocked(auth.currentStep).mockResolvedValue(signedIn);
    mocked(sync.setUpSync).mockResolvedValue({ kind: 'ready' });
    mocked(sync.deleteAccount).mockResolvedValue(undefined);
    mocked(sync.signOutAndForget).mockResolvedValue(undefined);
    await renderWithProviders(<MoniAccountScreen />);
    await fireEvent.press(await screen.findByTestId('account-delete'));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    expect(sync.deleteAccount).not.toHaveBeenCalled();
    await fireEvent.changeText(
      await screen.findByLabelText('Mot de passe, pour confirmer la suppression'),
      'Fictif-2026',
    );
    await fireEvent.press(screen.getByTestId('account-delete-confirm'));
    await waitFor(() => expect(sync.deleteAccount).toHaveBeenCalledWith('Fictif-2026'));
    expect(await screen.findByLabelText('Adresse e-mail')).toBeTruthy();
  });
});
