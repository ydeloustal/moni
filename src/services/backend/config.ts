/**
 * Moni accounts are built only with EXPO_PUBLIC_MONI_ACCOUNTS=1 (app.config.ts), on every platform.
 * Without the flag nothing in src/services/backend is ever called and the app stays offline. With it,
 * the account stays optional: without signing in, the app works exactly as before, offline.
 *
 * The values are public by design (inlined in the app bundle): the Supabase URL, its publishable key and the
 * Google Web client id. The database is closed to them: only the `sync` Edge Function reaches it.
 */
const env = {
  accounts: process.env.EXPO_PUBLIC_MONI_ACCOUNTS,
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
  publishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  syncServerId: process.env.EXPO_PUBLIC_MONI_SYNC_SERVER_ID,
};

export interface BackendConfig {
  supabaseUrl: string;
  publishableKey: string;
  /** Empty when "Sign in with Google" is not configured for this build. */
  googleWebClientId: string;
  /** Must match MONI_SYNC_SERVER_ID of the Edge Function: devices sign it at login. */
  syncServerId: string;
}

function read(): BackendConfig | null {
  if (env.accounts !== '1') return null;
  if (!env.supabaseUrl || !env.publishableKey) return null;
  return {
    supabaseUrl: env.supabaseUrl.replace(/\/+$/, ''),
    publishableKey: env.publishableKey,
    googleWebClientId: env.googleWebClientId ?? '',
    syncServerId: env.syncServerId ?? 'moni-sync',
  };
}

/** Null when accounts are not part of this build. */
export const backendConfig: BackendConfig | null = read();

export const accountsEnabled = backendConfig !== null;
