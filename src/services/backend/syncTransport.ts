/**
 * The app's only network door for the sync: one request to the `sync` Edge Function. It carries the user's
 * Supabase access token (which must be at the second-factor level) and, for device routes, the device
 * session token. Everything that comes back is checked cryptographically by the sync client.
 */
import type { ApiResponse } from '@/features/sync/domain/api';
import type { SyncTransport } from '@/features/sync/services/transport';
import { backendConfig } from './config';
import { supabase } from './supabase';

async function accessToken(): Promise<string | null> {
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token ?? null;
}

/** Longest wait for one request (answer included): past it, the request is dropped and retried later. */
export const REQUEST_TIMEOUT_MS = 25_000;

/** A request that got no complete answer in time. The automatic sync treats it as a passing failure. */
export class SyncTimeoutError extends Error {
  constructor() {
    super('Sync request timed out.');
    this.name = 'TimeoutError';
  }
}

async function call(path: string, init: RequestInit): Promise<ApiResponse> {
  if (!backendConfig) throw new Error('Moni accounts are not part of this build.');
  const token = await accessToken();
  if (!token) return { status: 401, body: { error: 'unauthorized', detail: 'signed out' } };
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${backendConfig.supabaseUrl}/functions/v1/sync${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        ...(init.headers as Record<string, string>),
        accept: 'application/json',
        apikey: backendConfig.publishableKey,
        authorization: `Bearer ${token}`,
      },
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      if (timedOut) throw error;
      body = { error: 'bad-request', detail: 'invalid JSON from server' };
    }
    return { status: response.status, body };
  } catch (error) {
    if (timedOut) throw new SyncTimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const syncTransport: SyncTransport = request =>
  call(request.path, {
    method: request.method,
    headers: {
      ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(request.token ? { 'x-moni-device-token': request.token } : {}),
    },
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
  });

/** Deletes the signed-in user and all their sync data on the server (cannot be undone). */
export async function deleteAccountOnServer(): Promise<void> {
  const result = await call('/account/delete', { method: 'POST' });
  if (result.status !== 200) throw new Error(`Account deletion failed (${result.status}).`);
}
