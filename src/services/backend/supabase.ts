/**
 * The Supabase client, created on first use and only in builds with accounts (config.ts). The session lives
 * in the keychain and is refreshed only while the app is in the foreground.
 */
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { AUTH_SECRET_PREFIX } from '@/features/sync/domain/crypto/passwordKeys';
import { backendConfig } from './config';
import { secureSessionStorage } from './secureSessionStorage';
import { fetchWithTimeout } from './timeoutFetch';

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  client = createClient(backendConfig.supabaseUrl, backendConfig.publishableKey, {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Web: "Sign in with Google" comes back to the app with a one-time code in the URL (PKCE).
      detectSessionInUrl: Platform.OS === 'web',
      flowType: 'pkce',
    },
    // Every Auth request (sign-in, token refresh) has a deadline: a silent server never freezes the sync.
    global: { fetch: fetchWithTimeout },
  });
  const created = client;
  AppState.addEventListener('change', state => {
    if (state === 'active') void created.auth.startAutoRefresh();
    else void created.auth.stopAutoRefresh();
  });
  return created;
}

/**
 * The stored session (refreshed when needed). A refresh that failed for lack of network or by timeout is
 * thrown (a passing failure: the session is still there), not taken for a sign-out.
 */
export async function currentSession(): Promise<Session | null> {
  const { data, error } = await supabase().auth.getSession();
  if (error?.name === 'AuthRetryableFetchError') throw error;
  return data.session;
}

/**
 * Checks a password without touching the app's session: signs in on a throwaway client, then closes that
 * new session at once. Used before a password change (the current password is asked again).
 * Takes authSecret (« Mn1-… »), never the password itself: anything else is refused before any request.
 */
export async function passwordIsCorrect(email: string, authSecret: string): Promise<boolean> {
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  if (!authSecret.startsWith(AUTH_SECRET_PREFIX)) throw new Error('Only authSecret is ever sent.');
  const probe = createClient(backendConfig.supabaseUrl, backendConfig.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fetchWithTimeout },
  });
  const { error } = await probe.auth.signInWithPassword({ email, password: authSecret });
  if (error) {
    if (error.code === 'invalid_credentials') return false;
    throw error;
  }
  await probe.auth.signOut({ scope: 'local' });
  return true;
}
