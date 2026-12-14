/**
 * Moni account sign-in (Supabase Auth): email + password or Google, then the authenticator app (TOTP),
 * required at every new sign-in. Emails carry 6-digit codes typed in the app: no link to open, no deep link.
 *
 * The password never decrypts anything: the budget is encrypted with keys that stay on the devices
 * (the recovery code or another device give them back, see syncService.ts).
 */
import { googleIdToken, googleSignInAvailable, googleSignOut } from '@/services/backend/google';
import { supabase } from '@/services/backend/supabase';

export type AuthStep =
  /** Nobody signed in on this device. */
  | { kind: 'signed-out' }
  /** Signed in with one factor, no authenticator app yet: it must be set up. */
  | { kind: 'totp-setup'; email: string }
  /** Signed in with one factor: the authenticator app's code is required. */
  | { kind: 'totp-required'; email: string }
  /** Fully signed in. */
  | { kind: 'signed-in'; email: string; userId: string };

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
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
    same_password: 'Choisis un mot de passe différent de l’actuel.',
  };
  if (messages[code]) throw new AuthError(messages[code]);
  if (error?.status === 0 || /network|fetch/i.test(error?.message ?? '')) {
    throw new AuthError('Pas de connexion à Internet. Réessaie quand tu es en ligne.');
  }
  throw new AuthError('Une erreur est survenue. Réessaie dans un instant.');
}

const auth = () => supabase().auth;

async function verifiedTotpFactor() {
  const { data, error } = await auth().mfa.listFactors();
  if (error) explain(error);
  return data.totp.find(f => f.status === 'verified') ?? null;
}

export async function currentStep(): Promise<AuthStep> {
  const { data } = await auth().getSession();
  const session = data.session;
  if (!session) return { kind: 'signed-out' };
  const email = session.user.email ?? '';
  const level = await auth().mfa.getAuthenticatorAssuranceLevel();
  if (level.data?.currentLevel === 'aal2') {
    return { kind: 'signed-in', email, userId: session.user.id };
  }
  return (await verifiedTotpFactor())
    ? { kind: 'totp-required', email }
    : { kind: 'totp-setup', email };
}

export { googleSignInAvailable };

/** Creates the account; a 6-digit code is emailed to confirm the address. */
export async function signUp(email: string, password: string): Promise<void> {
  const { error } = await auth().signUp({ email: email.trim(), password });
  if (error) explain(error);
}

export async function confirmEmail(email: string, code: string): Promise<AuthStep> {
  const { error } = await auth().verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'email',
  });
  if (error) explain(error);
  return currentStep();
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await auth().resend({ type: 'signup', email: email.trim() });
  if (error) explain(error);
}

export async function signIn(email: string, password: string): Promise<AuthStep> {
  const { error } = await auth().signInWithPassword({ email: email.trim(), password });
  if (error) explain(error);
  return currentStep();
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
  return currentStep();
}

/** Emails a 6-digit code to choose a new password. */
export async function requestPasswordReset(email: string): Promise<void> {
  const { error } = await auth().resetPasswordForEmail(email.trim());
  if (error) explain(error);
}

/** The code opens a one-factor session; the new password is set, then the TOTP is asked as usual. */
export async function resetPassword(
  email: string,
  code: string,
  password: string,
): Promise<AuthStep> {
  const verified = await auth().verifyOtp({
    email: email.trim(),
    token: code.trim(),
    type: 'recovery',
  });
  if (verified.error) explain(verified.error);
  const updated = await auth().updateUser({ password });
  if (updated.error) explain(updated.error);
  return currentStep();
}

export interface TotpEnrollment {
  factorId: string;
  /** otpauth:// URI, shown as a QR code for the authenticator app. */
  uri: string;
  /** Same secret, to type by hand. */
  secret: string;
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

export async function finishTotpSetup(factorId: string, code: string): Promise<AuthStep> {
  const { error } = await auth().mfa.challengeAndVerify({ factorId, code: code.trim() });
  if (error) explain(error);
  return currentStep();
}

export async function verifyTotp(code: string): Promise<AuthStep> {
  const factor = await verifiedTotpFactor();
  if (!factor) return currentStep();
  const { error } = await auth().mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
  if (error) explain(error);
  return currentStep();
}

export async function signOut(): Promise<void> {
  await auth().signOut({ scope: 'local' });
  await googleSignOut();
}
