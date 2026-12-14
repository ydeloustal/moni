/**
 * The Supabase client, created on first use and only in builds with accounts (config.ts). The session lives
 * in the keychain and is refreshed only while the app is in the foreground.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { backendConfig } from './config';
import { secureSessionStorage } from './secureSessionStorage';

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  client = createClient(backendConfig.supabaseUrl, backendConfig.publishableKey, {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
  const created = client;
  AppState.addEventListener('change', state => {
    if (state === 'active') void created.auth.startAutoRefresh();
    else void created.auth.stopAutoRefresh();
  });
  return created;
}
