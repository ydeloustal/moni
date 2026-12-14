/**
 * Web "Sign in with Google": the browser leaves for Google, then comes back to the account page, where the
 * Supabase client reads the one-time code from the URL (detectSessionInUrl). The second factor is asked
 * afterwards, as for every sign-in.
 */
import { backendConfig } from './config';
import { supabase } from './supabase';

export const googleSignInAvailable = (): boolean => Boolean(backendConfig?.googleWebClientId);

/** Never resolves with a token on the web: the page navigates to Google. */
export async function googleIdToken(): Promise<string | null> {
  const { error } = await supabase().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/moni-account` },
  });
  if (error) throw error;
  return null;
}

export async function googleSignOut(): Promise<void> {}
