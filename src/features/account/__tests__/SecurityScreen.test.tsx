/** Security page: lock settings always; 2FA, devices, password and recovery code once signed in. */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderWithProviders } from '@/test/render';
import { SecurityScreen } from '../screens/SecurityScreen';
import * as auth from '../services/authService';
import * as sync from '../services/syncService';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@/features/lock/components/LockSettings', () => {
  const { Text } = jest.requireActual('react-native');
  return { LockSettings: () => <Text>Réglages du verrouillage</Text> };
});
jest.mock('@/features/transfer/components/QrCode', () => ({ QrCode: () => null }));
jest.mock('@/services/backend/config', () => ({ accountsEnabled: true, backendConfig: {} }));
const mockLock = { hasPin: jest.fn(), checkPin: jest.fn(), owner: jest.fn() };
jest.mock('@/features/lock/services/lockService', () => ({
  hasPin: () => mockLock.hasPin(),
  checkPin: (pin: string) => mockLock.checkPin(pin),
}));
const mockKit = { noted: false };
jest.mock('../services/kitReminder', () => ({
  isKitNoted: async () => mockKit.noted,
  markKitNoted: async (noted: boolean) => void (mockKit.noted = noted),
}));
jest.mock('@/features/lock/services/biometrics', () => ({
  confirmDeviceOwner: (reason: string) => mockLock.owner(reason),
}));
jest.mock('../services/authService', () => ({
  AuthError: class AuthError extends Error {},
  ReauthenticationNeeded: class ReauthenticationNeeded extends Error {},
  currentStep: jest.fn(),
  confirmPassword: jest.fn(),
  requestPasswordReset: jest.fn(),
  resetPassword: jest.fn(),
  strongEnough: (p: string) => p.length >= 10,
  twoFactorStatus: jest.fn(),
  startTotpSetup: jest.fn(),
  finishTotpSetup: jest.fn(),
  createRecoveryCodes: jest.fn(),
  disableTwoFactor: jest.fn(),
  changePassword: jest.fn(),
  verifyTotp: jest.fn(),
  recoverTwoFactor: jest.fn(),
}));
jest.mock('../services/syncService', () => ({
  syncStatus: jest.fn(),
  listDevices: jest.fn(),
  revokeDevice: jest.fn(),
  recoveryKit: jest.fn(),
  repairPasswordLock: jest.fn(),
  renewRecoveryCode: jest.fn(),
  resealAfterPasswordChange: jest.fn(),
  incomingDeviceRequests: jest.fn(),
  approveDeviceRequest: jest.fn(),
  declineDeviceRequest: jest.fn(),
}));

const mocked = <T,>(fn: T) => fn as unknown as jest.Mock;
const signedIn = { kind: 'signed-in', email: 'a@moni.test', userId: 'u1', passwordAccount: true };
const day = Date.UTC(2026, 11, 14);

beforeEach(() => {
  jest.clearAllMocks();
  mockLock.hasPin.mockResolvedValue(false);
  mockKit.noted = false;
  mockLock.owner.mockResolvedValue('ok');
  mocked(auth.currentStep).mockResolvedValue(signedIn);
  mocked(auth.twoFactorStatus).mockResolvedValue({ enabled: false, recoveryCodesLeft: 0 });
  mocked(sync.syncStatus).mockResolvedValue({ linked: true, devices: 2 });
  mocked(sync.incomingDeviceRequests).mockResolvedValue([]);
  mocked(sync.listDevices).mockResolvedValue([
    { deviceId: 'aa', active: true, addedBy: 'genesis', addedAt: day, thisDevice: true },
    { deviceId: 'bb', active: true, addedBy: 'recovery', addedAt: day, thisDevice: false },
    { deviceId: 'cc', active: false, addedBy: 'device', addedAt: day, thisDevice: false },
  ]);
});

describe('Security page', () => {
  it('shows only the lock settings when signed out, with a way to the account', async () => {
    mocked(auth.currentStep).mockResolvedValue({ kind: 'signed-out' });
    await renderWithProviders(<SecurityScreen />);
    expect(screen.getByText('Réglages du verrouillage')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Ouvrir mon compte' })).toBeTruthy();
    expect(screen.queryByText('Appareils')).toBeNull();
  });

  it('lists the devices; removing one asks the password and offers the new recovery kit', async () => {
    mocked(sync.revokeDevice).mockResolvedValue({ recoveryCode: 'NEWC-ODE1' });
    await renderWithProviders(<SecurityScreen />);
    expect(await screen.findByText('Cet appareil')).toBeTruthy();
    expect(screen.getByText('1 appareil retiré.')).toBeTruthy();
    const revoke = screen.getAllByTestId('device-revoke');
    expect(revoke).toHaveLength(1);
    await fireEvent.press(revoke[0]);
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    expect(sync.revokeDevice).not.toHaveBeenCalled();
    await fireEvent.changeText(
      await screen.findByLabelText('Ton mot de passe (facultatif)'),
      'Fictif-2026',
    );
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    await waitFor(() => expect(sync.revokeDevice).toHaveBeenCalledWith('bb', 'Fictif-2026'));
    expect(await screen.findByText('Ton nouveau kit de secours')).toBeTruthy();
    expect(screen.getByTestId('recovery-code')).toHaveTextContent('NEWC ODE1');
  });

  it('removing a device is never blocked by the password (E1)', async () => {
    mocked(sync.revokeDevice).mockResolvedValue({ recoveryCode: 'NEWC-ODE1' });
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press((await screen.findAllByTestId('device-revoke'))[0]);
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await screen.findByLabelText('Ton mot de passe (facultatif)');
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    await waitFor(() => expect(sync.revokeDevice).toHaveBeenCalledWith('bb', undefined));
    expect(await screen.findByText('Ton nouveau kit de secours')).toBeTruthy();
  });

  it('reminds a Google-only account to note its kit until « Je l’ai noté » (M3)', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mocked(sync.recoveryKit).mockResolvedValue('KITC-ODE2');
    await renderWithProviders(<SecurityScreen />);
    expect(await screen.findByText('Note ton kit de secours')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('kit-reminder-show'));
    await fireEvent.press(await screen.findByTestId('identity-confirm'));
    await fireEvent.press(await screen.findByTestId('recovery-code-done'));
    await waitFor(() => expect(screen.queryByText('Note ton kit de secours')).toBeNull());
    expect(mockKit.noted).toBe(true);
  });

  it('an email account resets its password from Security, without signing out (E1)', async () => {
    mocked(auth.requestPasswordReset).mockResolvedValue(undefined);
    mocked(auth.resetPassword).mockResolvedValue(signedIn);
    mocked(sync.repairPasswordLock).mockResolvedValue({});
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press(await screen.findByTestId('forgot-send'));
    expect(auth.requestPasswordReset).toHaveBeenCalledWith('a@moni.test');
    await fireEvent.changeText(await screen.findByLabelText('Code reçu par e-mail'), '123456');
    await fireEvent.changeText(screen.getAllByLabelText('Nouveau mot de passe')[1], 'Nouveau-2027');
    await fireEvent.press(screen.getByTestId('forgot-reset'));
    await waitFor(() => expect(sync.repairPasswordLock).toHaveBeenCalled());
    expect(auth.resetPassword).toHaveBeenCalledWith('a@moni.test', '123456', 'Nouveau-2027');
    expect(await screen.findByText(/Nouveau mot de passe enregistré/)).toBeTruthy();
  });

  it('on the Web, a Google-only account must set a Moni code before seeing its kit (F1)', async () => {
    const { Platform } = jest.requireActual('react-native');
    const os = Platform.OS;
    Platform.OS = 'web';
    try {
      mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
      await renderWithProviders(<SecurityScreen />);
      await fireEvent.press(await screen.findByTestId('recovery-kit-show'));
      await fireEvent.press(await screen.findByTestId('identity-confirm'));
      expect(await screen.findByText(/Définis d’abord un code Moni/)).toBeTruthy();
      expect(sync.recoveryKit).not.toHaveBeenCalled();
      expect(mockLock.owner).not.toHaveBeenCalled();
    } finally {
      Platform.OS = os;
    }
  });

  it('a Google-only account confirms a removal with the Moni PIN', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mockLock.hasPin.mockResolvedValue(true);
    mockLock.checkPin
      .mockResolvedValueOnce({ ok: false, waitMs: 0, failures: 1 })
      .mockResolvedValueOnce({ ok: true });
    mocked(sync.revokeDevice).mockResolvedValue({ recoveryCode: 'NEWC-ODE1' });
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press((await screen.findAllByTestId('device-revoke'))[0]);
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    const field = await screen.findByLabelText('Ton code Moni, pour confirmer');
    await fireEvent.changeText(field, '000000');
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    expect(await screen.findByText('Code incorrect.')).toBeTruthy();
    expect(sync.revokeDevice).not.toHaveBeenCalled();
    await fireEvent.changeText(field, '123456');
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    await waitFor(() => expect(sync.revokeDevice).toHaveBeenCalledWith('bb', undefined));
  });

  it('shows the recovery kit again after the password', async () => {
    mocked(auth.confirmPassword)
      .mockRejectedValueOnce(new auth.AuthError('Mot de passe incorrect.'))
      .mockResolvedValue(undefined);
    mocked(sync.recoveryKit).mockResolvedValue('KITC-ODE2');
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press(await screen.findByTestId('recovery-kit-show'));
    await fireEvent.changeText(
      await screen.findByLabelText('Ton mot de passe, pour confirmer'),
      'faux',
    );
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    expect(await screen.findByText('Mot de passe incorrect.')).toBeTruthy();
    expect(sync.recoveryKit).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    await waitFor(() => expect(screen.getByTestId('recovery-code')).toHaveTextContent('KITC ODE2'));
    expect(screen.getByText('Ton kit de secours')).toBeTruthy();
  });

  it('a Google-only account without a Moni PIN confirms with the phone lock', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    mockLock.owner.mockResolvedValueOnce('failed').mockResolvedValueOnce('ok');
    mocked(sync.recoveryKit).mockResolvedValue('KITC-ODE2');
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press(await screen.findByTestId('recovery-kit-show'));
    await fireEvent.press(await screen.findByTestId('identity-confirm'));
    expect(await screen.findByText('Confirmation annulée ou refusée.')).toBeTruthy();
    expect(sync.recoveryKit).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('identity-confirm'));
    await waitFor(() => expect(screen.getByTestId('recovery-code')).toHaveTextContent('KITC ODE2'));
    expect(auth.confirmPassword).not.toHaveBeenCalled();
  });

  it('offers no 2FA to an account that only signs in with Google', async () => {
    mocked(auth.currentStep).mockResolvedValue({ ...signedIn, passwordAccount: false });
    await renderWithProviders(<SecurityScreen />);
    expect(await screen.findByText('Cet appareil')).toBeTruthy();
    expect(screen.queryByTestId('two-factor-enable')).toBeNull();
    expect(auth.twoFactorStatus).not.toHaveBeenCalled();
  });

  it('turns 2FA on and shows the 10 recovery codes once', async () => {
    const codes = Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-DDD${i}`);
    mocked(auth.startTotpSetup).mockResolvedValue({
      factorId: 'f',
      uri: 'otpauth://x',
      secret: 'S',
    });
    mocked(auth.finishTotpSetup).mockResolvedValue(codes);
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.press(await screen.findByTestId('two-factor-enable'));
    await fireEvent.changeText(
      await screen.findByLabelText('Code à 6 chiffres de l’application'),
      '123456',
    );
    await fireEvent.press(screen.getByTestId('totp-enable'));
    await waitFor(() => expect(screen.getAllByTestId('mfa-recovery-code')).toHaveLength(10));
    expect(auth.finishTotpSetup).toHaveBeenCalledWith('f', '123456');
  });

  it('tells an older account with 2FA that it can now turn it off', async () => {
    mocked(auth.twoFactorStatus).mockResolvedValue({ enabled: true, recoveryCodesLeft: 0 });
    mocked(auth.disableTwoFactor).mockResolvedValue(undefined);
    await renderWithProviders(<SecurityScreen />);
    expect(await screen.findByText(/désormais facultative/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('two-factor-disable'));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(auth.disableTwoFactor).toHaveBeenCalled());
  });

  it('changes the password and seals the recovery key again', async () => {
    const keys = { oldWrapKey: new Uint8Array(32), newWrapKey: new Uint8Array(32).fill(1) };
    mocked(auth.changePassword).mockResolvedValue(keys);
    mocked(sync.resealAfterPasswordChange).mockResolvedValue({});
    await renderWithProviders(<SecurityScreen />);
    await fireEvent.changeText(await screen.findByLabelText('Mot de passe actuel'), 'Fictif-2026');
    await fireEvent.changeText(screen.getByLabelText('Nouveau mot de passe'), 'Nouveau-2027');
    await fireEvent.press(screen.getByTestId('password-change'));
    expect(await screen.findByText('Mot de passe changé.')).toBeTruthy();
    expect(sync.resealAfterPasswordChange).toHaveBeenCalledWith(keys.oldWrapKey, keys.newWrapKey);
  });

  it('creates a new recovery code, shown once', async () => {
    mocked(sync.renewRecoveryCode).mockResolvedValue({ recoveryCode: 'WXYZ-1234' });
    await renderWithProviders(<SecurityScreen />);
    // Email account: the password seals the new key for the next devices.
    await fireEvent.changeText(await screen.findByLabelText('Ton mot de passe'), 'Fictif-2026');
    await fireEvent.press(screen.getByRole('button', { name: 'Créer un nouveau code de secours' }));
    await fireEvent.press(await screen.findByTestId('confirm-accept'));
    await waitFor(() => expect(screen.getByTestId('recovery-code')).toHaveTextContent('WXYZ 1234'));
  });
});
