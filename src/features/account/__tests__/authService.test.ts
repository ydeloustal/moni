/**
 * Sign-in with password-derived keys, migration of older accounts, optional second factor, 2FA recovery,
 * password change. Supabase is replaced by a fake; the password keys use a fast scrypt cost.
 */
import * as auth from '../services/authService';
import { passwordSession } from '../services/passwordSession';

const mockAuth = {
  signInWithPassword: jest.fn(),
  signInWithIdToken: jest.fn(),
  signUp: jest.fn(),
  getSession: jest.fn(),
  updateUser: jest.fn(),
  verifyOtp: jest.fn(),
  reauthenticate: jest.fn(),
  refreshSession: jest.fn(),
  signOut: jest.fn(),
  mfa: {
    getAuthenticatorAssuranceLevel: jest.fn(),
    listFactors: jest.fn(),
    challengeAndVerify: jest.fn(),
    unenroll: jest.fn(),
  },
};
const mockPasswordIsCorrect = jest.fn();
const mockTransport = jest.fn();

/** Derivations running at the same time (scrypt costs 32 MiB each on a phone). */
const mockKdf = { active: 0, peak: 0 };
jest.mock('@/features/sync/domain/crypto/passwordKeys', () => {
  const actual = jest.requireActual('@/features/sync/domain/crypto/passwordKeys');
  return {
    ...actual,
    derivePasswordKeys: async (email: string, password: string) => {
      mockKdf.active += 1;
      mockKdf.peak = Math.max(mockKdf.peak, mockKdf.active);
      try {
        await new Promise(resolve => setTimeout(resolve, 1));
        return await actual.derivePasswordKeys(email, password, { N: 16, r: 8, p: 1 });
      } finally {
        mockKdf.active -= 1;
      }
    },
  };
});
jest.mock('@/services/backend/supabase', () => ({
  supabase: () => ({ auth: mockAuth }),
  passwordIsCorrect: (...args: unknown[]) => mockPasswordIsCorrect(...args),
}));
jest.mock('@/services/backend/google', () => ({
  googleIdToken: jest.fn(async () => 'google-id-token'),
  googleSignInAvailable: () => false,
  googleSignOut: jest.fn(),
}));
jest.mock('@/services/backend/syncTransport', () => ({
  syncTransport: (...args: unknown[]) => mockTransport(...args),
}));

const ok = { data: {}, error: null };
const invalid = { data: {}, error: { code: 'invalid_credentials', status: 400 } };
const user = { id: 'u1', email: 'a@moni.test', app_metadata: { providers: ['email'] } };

function level(current: 'aal1' | 'aal2', next: 'aal1' | 'aal2', methods?: string[]) {
  mockAuth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: {
      currentLevel: current,
      nextLevel: next,
      ...(methods
        ? { currentAuthenticationMethods: methods.map(method => ({ method, timestamp: 1 })) }
        : {}),
    },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  passwordSession.clear();
  mockAuth.getSession.mockResolvedValue({ data: { session: { user } } });
  mockAuth.updateUser.mockResolvedValue(ok);
  level('aal1', 'aal1');
});

describe('sign-in with password keys', () => {
  it('sends authSecret, never the password, and needs no second factor by default', async () => {
    mockAuth.signInWithPassword.mockResolvedValue(ok);
    const step = await auth.signIn(' A@moni.test ', 'Fictif-2026');
    const sent = mockAuth.signInWithPassword.mock.calls[0][0];
    expect(sent.email).toBe('a@moni.test');
    expect(sent.password).toMatch(/^Mn1-/);
    expect(sent.password).not.toContain('Fictif');
    expect(step).toMatchObject({ kind: 'signed-in', passwordAccount: true });
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
    expect(passwordSession.keysFor('a@moni.test')?.wrapKey).toHaveLength(32);
  });

  it('never sends anything but authSecret, even when the server refuses (no raw-password fallback)', async () => {
    const password = 'Mauvais-2026';
    mockAuth.signInWithPassword.mockResolvedValue(invalid);
    mockPasswordIsCorrect.mockResolvedValue(false);
    await expect(auth.signIn('a@moni.test', password)).rejects.toThrow('Mot de passe oublié');
    await expect(auth.unlockWithPassword('a@moni.test', password)).rejects.toThrow(
      'Mot de passe incorrect.',
    );
    await expect(auth.changePassword(password, 'Nouveau-2027')).rejects.toThrow(
      'Mot de passe actuel incorrect.',
    );
    const sent = [
      ...mockAuth.signInWithPassword.mock.calls.map(([c]) => c.password as string),
      ...mockPasswordIsCorrect.mock.calls.map(([, secret]) => secret as string),
    ];
    expect(sent).toHaveLength(3);
    for (const value of sent) {
      expect(value).toMatch(/^Mn1-/);
      expect(value).not.toContain(password);
    }
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
    expect(passwordSession.current()).toBeNull();
  });

  it('refuses a wrong password with one authSecret attempt and points to « Mot de passe oublié »', async () => {
    mockAuth.signInWithPassword.mockResolvedValue(invalid);
    await expect(auth.signIn('a@moni.test', 'Mauvais-2026')).rejects.toThrow(
      auth.WRONG_PASSWORD_HINT,
    );
    expect(mockAuth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(mockAuth.signInWithPassword.mock.calls[0][0].password).toMatch(/^Mn1-/);
    expect(passwordSession.current()).toBeNull();
  });
});

describe('forgotten password', () => {
  it('sets the new authSecret at once without 2FA, after the code with 2FA', async () => {
    mockAuth.verifyOtp.mockResolvedValue(ok);
    await auth.resetPassword('a@moni.test', '123456', 'Nouveau-2027');
    expect(mockAuth.updateUser.mock.calls[0][0].password).toMatch(/^Mn1-/);

    jest.clearAllMocks();
    level('aal1', 'aal2');
    expect((await auth.resetPassword('a@moni.test', '123456', 'Nouveau-2027')).kind).toBe(
      'totp-required',
    );
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
    expect(passwordSession.current()?.pendingReset).toBe(true);
  });
});

describe('second factor', () => {
  it('is never asked after a Google sign-in, even when a TOTP factor exists', async () => {
    const googleUser = { id: 'g1', email: 'g@moni.test', app_metadata: { providers: ['google'] } };
    mockAuth.getSession.mockResolvedValue({ data: { session: { user: googleUser } } });
    mockAuth.signInWithIdToken.mockResolvedValue(ok);
    level('aal1', 'aal2', ['oauth']);
    expect(await auth.signInWithGoogle()).toEqual({
      kind: 'signed-in',
      email: 'g@moni.test',
      userId: 'g1',
      passwordAccount: false,
    });
    // The factor itself is never touched.
    expect(mockAuth.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('is asked after a password sign-in, including on a mixed (email + Google) account', async () => {
    const mixed = {
      id: 'm1',
      email: 'm@moni.test',
      app_metadata: { providers: ['email', 'google'] },
    };
    mockAuth.getSession.mockResolvedValue({ data: { session: { user: mixed } } });
    level('aal1', 'aal2', ['password']);
    expect((await auth.currentStep()).kind).toBe('totp-required');
    // Same account, Google sign-in: no code.
    level('aal1', 'aal2', ['oauth']);
    expect(await auth.currentStep()).toMatchObject({ kind: 'signed-in', passwordAccount: true });
    // Emailed code (forgotten password) or unknown methods: asked (fail closed).
    level('aal1', 'aal2', ['recovery']);
    expect((await auth.currentStep()).kind).toBe('totp-required');
    level('aal1', 'aal2');
    expect((await auth.currentStep()).kind).toBe('totp-required');
  });

  it('a 2FA recovery code removes the factor and finishes the sign-in', async () => {
    mockTransport.mockResolvedValue({ status: 200, body: { recovered: true } });
    mockAuth.refreshSession.mockResolvedValue(ok);
    const step = await auth.recoverTwoFactor('ABCD-EFGH-JKMN-PQRS');
    expect(mockTransport).toHaveBeenCalledWith({
      method: 'POST',
      path: '/mfa/recover',
      body: { code: 'ABCD-EFGH-JKMN-PQRS' },
    });
    expect(step.kind).toBe('signed-in');
  });

  it('does not hide a failed session refresh after a recovery code or turning 2FA off', async () => {
    mockTransport.mockResolvedValue({ status: 200, body: { recovered: true } });
    mockAuth.refreshSession.mockResolvedValue({ data: {}, error: { status: 0, message: 'x' } });
    await expect(auth.recoverTwoFactor('ABCD-EFGH-JKMN-PQRS')).rejects.toThrow(
      'reconnecte-toi avec ton mot de passe',
    );
    mockAuth.mfa.listFactors.mockResolvedValue({ data: { totp: [] }, error: null });
    await expect(auth.disableTwoFactor()).rejects.toThrow('session n’a pas pu être mise à jour');
  });

  it('a wrong recovery code is explained', async () => {
    mockTransport.mockResolvedValue({ status: 403, body: { detail: 'wrong code' } });
    await expect(auth.recoverTwoFactor('NOPE')).rejects.toThrow(
      'Code de récupération incorrect ou déjà utilisé.',
    );
  });

  it('turning 2FA on returns the 10 codes, turning it off deletes them', async () => {
    const codes = Array.from({ length: 10 }, (_, i) => `AAAA-BBBB-CCCC-000${i}`);
    mockAuth.mfa.challengeAndVerify.mockResolvedValue(ok);
    mockTransport.mockResolvedValue({ status: 201, body: { codes } });
    expect(await auth.finishTotpSetup('f1', '123456')).toEqual(codes);

    mockAuth.mfa.listFactors.mockResolvedValue({ data: { totp: [{ id: 'f1' }] }, error: null });
    mockAuth.mfa.unenroll.mockResolvedValue(ok);
    mockAuth.refreshSession.mockResolvedValue(ok);
    mockTransport.mockResolvedValue({ status: 200, body: { deleted: true } });
    await auth.disableTwoFactor();
    expect(mockAuth.mfa.unenroll).toHaveBeenCalledWith({ factorId: 'f1' });
    expect(mockTransport).toHaveBeenLastCalledWith({
      method: 'POST',
      path: '/mfa/recovery-codes/delete',
      body: undefined,
    });
  });
});

describe('password confirmation before deleting the account', () => {
  it('checks authSecret only, and refuses a wrong password', async () => {
    mockPasswordIsCorrect.mockResolvedValueOnce(false);
    await expect(auth.confirmPassword('Mauvais-2026')).rejects.toThrow('Mot de passe incorrect.');
    mockPasswordIsCorrect.mockResolvedValueOnce(true);
    await expect(auth.confirmPassword('Fictif-2026')).resolves.toBeUndefined();
    for (const [email, secret] of mockPasswordIsCorrect.mock.calls) {
      expect(email).toBe('a@moni.test');
      expect(secret).toMatch(/^Mn1-/);
    }
    expect(passwordSession.current()).toBeNull();
  });
});

describe('password change', () => {
  it('checks the current password, then sets the new authSecret', async () => {
    mockPasswordIsCorrect.mockResolvedValue(false);
    await expect(auth.changePassword('Mauvais-2026', 'Nouveau-2027')).rejects.toThrow(
      'Mot de passe actuel incorrect.',
    );
    mockPasswordIsCorrect.mockResolvedValueOnce(true);
    mockKdf.peak = 0;
    const result = await auth.changePassword('Fictif-2026', 'Nouveau-2027');
    expect(mockAuth.updateUser.mock.calls[0][0].password).toMatch(/^Mn1-/);
    expect(result.oldWrapKey).not.toEqual(result.newWrapKey);
    // The two scrypt derivations run one after the other, never together.
    expect(mockKdf.peak).toBe(1);
  });

  it('asks the emailed code when Supabase wants a reauthentication', async () => {
    mockPasswordIsCorrect.mockResolvedValue(true);
    mockAuth.updateUser.mockResolvedValueOnce({
      data: {},
      error: { code: 'reauthentication_needed' },
    });
    mockAuth.reauthenticate.mockResolvedValue(ok);
    await expect(auth.changePassword('Fictif-2026', 'Nouveau-2027')).rejects.toBeInstanceOf(
      auth.ReauthenticationNeeded,
    );
    expect(mockAuth.reauthenticate).toHaveBeenCalled();
    await auth.changePassword('Fictif-2026', 'Nouveau-2027', '654321');
    expect(mockAuth.updateUser).toHaveBeenLastCalledWith(
      expect.objectContaining({ nonce: '654321' }),
    );
  });

  it('refuses a weak new password on the device (Supabase only sees authSecret)', async () => {
    await expect(auth.changePassword('Fictif-2026', 'court')).rejects.toThrow('10 caractères');
  });
});
