/**
 * Moni account sign-in (Supabase Auth): email + password or Google, then the authenticator app (TOTP) only
 * for users who turned it on (optional since 14/12/2026), and only after a password sign-in: a Google
 * sign-in never asks for it (the factor is kept, simply not required; secondFactor.ts). Emails carry
 * 6-digit codes typed in the app.
 *
 * Email accounts: the password never leaves the device. scrypt + HKDF turn it into `authSecret`, sent to
 * Supabase in its place, and `wrapKey`, which opens the recovery key sealed on the server so that a new
 * device joins the sync on its own (SYNC_PROTOCOLE § 15, passwordSession.ts).
 *
 * Only authSecret (« Mn1-… ») is ever sent to Supabase, never the password itself, even when the sign-in
 * fails: a hostile server answering "invalid credentials" must not obtain the password (it opens the sealed
 * recovery key). Beta accounts created before the switch to authSecret move over with "forgotten password"
 * (docs/COMPTES_MISE_EN_PLACE.md, migration).
 */
import {
  derivePasswordKeys,
  normalizeEmail,
  type PasswordKeys,
} from '@/features/sync/domain/crypto/passwordKeys';
import { totpAppliesTo } from '@/features/sync/domain/secondFactor';
import { googleIdToken, googleSignInAvailable, googleSignOut } from '@/services/backend/google';
import { passwordIsCorrect, supabase } from '@/services/backend/supabase';
import { syncTransport } from '@/services/backend/syncTransport';
import { passwordSession } from './passwordSession';

export type AuthStep =
  /** Nobody signed in on this device. */
  | { kind: 'signed-out' }
  /** Signed in with the password: the authenticator app's code is required (never after Google). */
  | { kind: 'totp-required'; email: string }
  /**
   * Fully signed in. `passwordAccount`: the account has an email + password identity (false for an account
   * that only signs in with Google; true for a mixed account, whatever the sign-in used now).
   */
  | { kind: 'signed-in'; email: string; userId: string; passwordAccount?: boolean };

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

/** Supabase asks to confirm a password change with a code sent by email (old session). */
export class ReauthenticationNeeded extends AuthError {
  constructor() {
    super('Pour ta sécurité, saisis le code que nous venons de t’envoyer par e-mail.');
    this.name = 'ReauthenticationNeeded';
  }
}

/** Supabase error codes, in words a user understands. */
function explain(error: { code?: string; message?: string; status?: number } | null): never {
  const code = error?.code ?? '';
  const messages: Record<string, string> = {
    invalid_credentials: 'Adresse ou mot de passe incorrect.',
    email_not_confirmed: 'Confirme d’abord ton adresse avec le code reçu par e-mail.',
    user_already_exists: 'Un compte existe déjà avec cette adresse.',
    email_exists: 'Un compte existe déjà avec cette adresse.',
    weak_password:
      'Mot de passe trop faible : 10 caractères au moins, avec majuscules, minuscules et chiffres.',
    otp_expired: 'Code expiré ou incorrect. Demande un nouveau code.',
    mfa_verification_failed: 'Code incorrect. Vérifie l’heure de ton téléphone et réessaie.',
    over_email_send_rate_limit: 'Trop d’e-mails envoyés. Réessaie dans quelques minutes.',
    over_request_rate_limit: 'Trop de tentatives. Réessaie dans quelques minutes.',
    reauthentication_needed: 'Reconnecte-toi pour changer ton mot de passe.',
    reauthentication_not_valid: 'Code incorrect ou expiré. Demande un nouveau code.',
    same_password: 'Choisis un mot de passe différent de l’actuel.',
    insufficient_aal: 'Saisis d’abord le code de ton application d’authentification.',
  };
  if (messages[code]) throw new AuthError(messages[code]);
  if (error?.status === 0 || /network|fetch/i.test(error?.message ?? '')) {
    throw new AuthError('Pas de connexion à Internet. Réessaie quand tu es en ligne.');
  }
  throw new AuthError('Une erreur est survenue. Réessaie dans un instant.');
}

const auth = () => supabase().auth;

/** Rules checked on the device: Supabase only sees authSecret, never the password itself. */
export const strongEnough = (password: string) =>
  password.length >= 10 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);

const keysOf = (email: string, password: string) => derivePasswordKeys(email, password);

async function verifiedTotpFactor() {
  const { data, error } = await auth().mfa.listFactors();
  if (error) explain(error);
  return data.totp.find(f => f.status === 'verified') ?? null;
}

/**
 * Work left after the second factor: a new password chosen with "forgotten password". Supabase refuses it
 * before aal2 when 2FA is on.
 */
async function finishPasswordWork(): Promise<void> {
  const held = passwordSession.current();
  if (!held?.pendingReset) return;
  const { error } = await auth().updateUser({ password: held.keys.authSecret });
  if (!error || error.code === 'same_password') {
    passwordSession.update({ pendingReset: false });
  } else if (error.code !== 'insufficient_aal') {
    explain(error);
  }
}

export async function currentStep(): Promise<AuthStep> {
  const { data, error } = await auth().getSession();
  // Token refresh failed for lack of network or by timeout: a passing failure, not a sign-out.
  if (error?.name === 'AuthRetryableFetchError') throw error;
  const session = data.session;
  if (!session) return { kind: 'signed-out' };
  const email = session.user.email ?? '';
  const level = await auth().mfa.getAuthenticatorAssuranceLevel();
  // 2FA is optional: aal2 is needed only when a verified factor exists (nextLevel says so), and only for a
  // session opened with the password (amr), never for a Google one. Unknown methods: the code is asked.
  if (
    level.data?.currentLevel !== 'aal2' &&
    level.data?.nextLevel === 'aal2' &&
    totpAppliesTo(level.data?.currentAuthenticationMethods)
  ) {
    return { kind: 'totp-required', email };
  }
  const providers = (session.user.app_metadata?.providers as string[] | undefined) ?? [
    session.user.app_metadata?.provider as string,
  ];
  return {
    kind: 'signed-in',
    email,
    userId: session.user.id,
    passwordAccount: providers.includes('email'),
  };
}

/** After every step that may complete the sign-in. */
async function nextStep(): Promise<AuthStep> {
  const step = await currentStep();
  if (step.kind === 'signed-in') await finishPasswordWork();
  return step;
}

export { googleSignInAvailable };

/** Creates the account; a 6-digit code is emailed to confirm the address. */
export async function signUp(email: string, password: string): Promise<void> {
  const keys = await keysOf(email, password);
  const { error } = await auth().signUp({
    email: normalizeEmail(email),
    password: keys.authSecret,
  });
  if (error) explain(error);
  passwordSession.remember(email, keys);
}

export async function confirmEmail(email: string, code: string): Promise<AuthStep> {
  const { error } = await auth().verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'email',
  });
  if (error) explain(error);
  return nextStep();
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await auth().resend({ type: 'signup', email: email.trim() });
  if (error) explain(error);
}

/** Shown when the sign-in is refused: beta accounts from before authSecret must choose a new password. */
export const WRONG_PASSWORD_HINT =
  'Adresse ou mot de passe incorrect. Compte créé pendant la bêta avant le 15/12/2026 ? ' +
  'Choisis « Mot de passe oublié » : un code par e-mail te permet d’en définir un nouveau.';

/** Signs in with authSecret only: the password itself is never sent, even to explain a failure. */
export async function signIn(email: string, password: string): Promise<AuthStep> {
  const keys = await keysOf(email, password);
  const { error } = await auth().signInWithPassword({
    email: normalizeEmail(email),
    password: keys.authSecret,
  });
  if (error?.code === 'invalid_credentials') throw new AuthError(WRONG_PASSWORD_HINT);
  if (error) explain(error);
  passwordSession.remember(email, keys);
  return nextStep();
}

/** The password typed again after a restart, for a device that still has to join (keys in memory only). */
export async function unlockWithPassword(email: string, password: string): Promise<PasswordKeys> {
  const keys = await keysOf(email, password);
  if (!(await passwordIsCorrect(normalizeEmail(email), keys.authSecret))) {
    throw new AuthError('Mot de passe incorrect.');
  }
  passwordSession.remember(email, keys);
  return keys;
}

/**
 * Checks the signed-in user's password again before an irreversible action (account deletion), through
 * authSecret only. Throws when it is wrong; nothing is kept in memory.
 */
export async function confirmPassword(password: string): Promise<void> {
  const { data } = await auth().getSession();
  const email = data.session?.user.email;
  if (!email) throw new AuthError('Reconnecte-toi pour continuer.');
  const keys = await keysOf(email, password);
  keys.wrapKey.fill(0);
  if (!(await passwordIsCorrect(normalizeEmail(email), keys.authSecret))) {
    throw new AuthError('Mot de passe incorrect.');
  }
}

/** Null when the user closed Google's window. */
export async function signInWithGoogle(): Promise<AuthStep | null> {
  let token: string | null;
  try {
    token = await googleIdToken();
  } catch {
    throw new AuthError('La connexion avec Google n’a pas abouti. Réessaie.');
  }
  if (!token) return null;
  const { error } = await auth().signInWithIdToken({ provider: 'google', token });
  if (error) explain(error);
  passwordSession.clear();
  return currentStep();
}

/** Emails a 6-digit code to choose a new password. */
export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await auth().resetPasswordForEmail(email.trim());
  if (error) explain(error);
}

/**
 * The code opens a one-factor session. The new password is set at once, or after the authenticator code
 * when 2FA is on (Supabase requires aal2). The sealed recovery key no longer opens: the next sync setup
 * repairs it (account screen).
 */
export async function resetPassword(
  email: string,
  code: string,
  password: string,
): Promise<AuthStep> {
  const keys = await keysOf(email, password);
  const verified = await auth().verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'recovery',
  });
  if (verified.error) explain(verified.error);
  passwordSession.remember(email, keys, { pendingReset: true });
  return nextStep();
}

/**
 * Password change while signed in: the current password is checked, the new authSecret replaces the old
 * one. Returns both wrap keys so that the sync seals the recovery key again (syncService).
 * `nonce`: the code emailed by Supabase when the session is too old (ReauthenticationNeeded).
 */
export async function changePassword(
  current: string,
  next: string,
  nonce?: string,
): Promise<{ oldWrapKey: Uint8Array; newWrapKey: Uint8Array }> {
  const { data } = await auth().getSession();
  const email = data.session?.user.email;
  if (!email) throw new AuthError('Reconnecte-toi pour changer ton mot de passe.');
  if (!strongEnough(next)) {
    throw new AuthError('10 caractères au moins, avec majuscules, minuscules et chiffres.');
  }
  // One scrypt at a time (32 MiB each): two at once are too much for a modest phone.
  const oldKeys = await keysOf(email, current);
  if (!(await passwordIsCorrect(email, oldKeys.authSecret))) {
    throw new AuthError('Mot de passe actuel incorrect.');
  }
  const newKeys = await keysOf(email, next);
  const { error } = await auth().updateUser({
    password: newKeys.authSecret,
    ...(nonce ? { nonce: nonce.trim() } : {}),
  });
  if (error?.code === 'reauthentication_needed') {
    const sent = await auth().reauthenticate();
    if (sent.error) explain(sent.error);
    throw new ReauthenticationNeeded();
  }
  if (error) explain(error);
  passwordSession.remember(email, newKeys);
  return { oldWrapKey: oldKeys.wrapKey, newWrapKey: newKeys.wrapKey };
}

/* ---------- second factor (optional) ---------- */

export interface TotpEnrollment {
  factorId: string;
  /** otpauth:// URI, shown as a QR code for the authenticator app. */
  uri: string;
  /** Same secret, to type by hand. */
  secret: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  /** 2FA recovery codes not used yet. */
  recoveryCodesLeft: number;
}

async function accountApi(method: 'GET' | 'POST', path: string, body?: unknown) {
  const response = await syncTransport({ method, path, body });
  if (response.status < 200 || response.status >= 300) {
    const detail = (response.body as { detail?: string } | null)?.detail;
    if (response.status === 403 && detail === 'wrong code') {
      throw new AuthError('Code de récupération incorrect ou déjà utilisé.');
    }
    throw new AuthError('Une erreur est survenue. Vérifie ta connexion et réessaie.');
  }
  return response.body as Record<string, unknown>;
}

export async function twoFactorStatus(): Promise<TwoFactorStatus> {
  const factor = await verifiedTotpFactor();
  if (!factor) return { enabled: false, recoveryCodesLeft: 0 };
  const body = await accountApi('GET', '/mfa/recovery-codes');
  return { enabled: true, recoveryCodesLeft: Number(body.remaining) || 0 };
}

export async function startTotpSetup(): Promise<TotpEnrollment> {
  // An unfinished enrolment from a previous attempt blocks a new one with the same name.
  const { data: factors } = await auth().mfa.listFactors();
  for (const factor of factors?.all ?? []) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      await auth().mfa.unenroll({ factorId: factor.id });
    }
  }
  const { data, error } = await auth().mfa.enroll({
    factorType: 'totp',
    friendlyName: 'Moni',
    issuer: 'Moni',
  });
  if (error) explain(error);
  return { factorId: data.id, uri: data.totp.uri, secret: data.totp.secret };
}

/** Verifies the first code (the session becomes aal2), then returns the 10 recovery codes, shown once. */
export async function finishTotpSetup(factorId: string, code: string): Promise<string[]> {
  const { error } = await auth().mfa.challengeAndVerify({ factorId, code: code.trim() });
  if (error) explain(error);
  return createRecoveryCodes();
}

/** New set of 10 codes (the previous ones stop working). Needs an aal2 session. */
export async function createRecoveryCodes(): Promise<string[]> {
  const body = await accountApi('POST', '/mfa/recovery-codes');
  const codes = body.codes;
  if (!Array.isArray(codes) || !codes.every(c => typeof c === 'string')) {
    throw new AuthError('Une erreur est survenue. Réessaie dans un instant.');
  }
  return codes as string[];
}

/** Turns 2FA off (Supabase requires aal2, i.e. the authenticator code of this session). */
export async function disableTwoFactor(): Promise<void> {
  const { data, error } = await auth().mfa.listFactors();
  if (error) explain(error);
  for (const factor of data.totp) {
    const removed = await auth().mfa.unenroll({ factorId: factor.id });
    if (removed.error) explain(removed.error);
  }
  // Still with the aal2 token: the codes belonged to the removed factor.
  await accountApi('POST', '/mfa/recovery-codes/delete');
  await refreshAfterFactorChange(
    'La double authentification est désactivée, mais ta session n’a pas pu être mise à jour. Vérifie ta connexion, puis reconnecte-toi si besoin.',
  );
}

/** The session must reflect a factor removed on the server (aal): a failure is reported, not ignored. */
async function refreshAfterFactorChange(message: string): Promise<void> {
  const { error } = await auth().refreshSession();
  if (error) throw new AuthError(message);
}

export async function verifyTotp(code: string): Promise<AuthStep> {
  const factor = await verifiedTotpFactor();
  if (!factor) return nextStep();
  const { error } = await auth().mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
  if (error) explain(error);
  return nextStep();
}

/**
 * Phone lost: a 2FA recovery code (aal1 session) removes the second factor, then the sign-in goes on.
 * The user can turn 2FA on again from the Security page.
 */
export async function recoverTwoFactor(code: string): Promise<AuthStep> {
  await accountApi('POST', '/mfa/recover', { code });
  await refreshAfterFactorChange(
    'Code accepté : la double authentification est retirée. Ta session n’a pas pu être mise à jour : reconnecte-toi avec ton mot de passe.',
  );
  return nextStep();
}

/** Closes the Supabase session and forgets the password keys. The sync state is handled by syncService. */
export async function signOut(): Promise<void> {
  passwordSession.clear();
  await auth().signOut({ scope: 'local' });
  await googleSignOut();
}
