/**
 * Moni sync API (Supabase Edge Function). Every request needs:
 *   - `Authorization: Bearer <Supabase access token>` of a user who passed the second factor (aal2);
 *   - for device routes, `x-moni-device-token`: the session the device opened by signing a challenge.
 * The rules live in server/sync-core (copied to _shared/moni by scripts/sync-edge-shared.mjs).
 *
 * Extra route, outside the sync protocol: POST /account/delete deletes the signed-in user and, by cascade,
 * all their sync data.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import postgres from 'npm:postgres@3.4.7';
import { createSyncHandler } from '../_shared/moni/server/sync-core/handler.ts';
import type { ApiRequest, HttpMethod } from '../_shared/moni/src/features/sync/domain/api.ts';
import { postgresRepository } from './postgresRepository.ts';

const MAX_BODY = 24 * 1024 * 1024;
const SERVER_ID = Deno.env.get('MONI_SYNC_SERVER_ID') ?? 'moni-sync';

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { max: 3, prepare: false });
const auth = createClient(url, anonKey, { auth: { persistSession: false } }).auth;
const admin = createClient(url, serviceKey, { auth: { persistSession: false } }).auth.admin;

const sync = createSyncHandler({
  serverId: SERVER_ID,
  repository: postgresRepository(sql),
  random: length => crypto.getRandomValues(new Uint8Array(length)),
  now: Date.now,
  requireUser: true,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

/** The signed-in user, only once they passed the second factor. */
async function userOf(request: Request): Promise<string | null> {
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return null;
  const { data, error } = await auth.getClaims(header.slice(7));
  if (error || !data?.claims) return null;
  const { sub, aal, role } = data.claims as { sub?: string; aal?: string; role?: string };
  if (role !== 'authenticated' || aal !== 'aal2' || !sub) return null;
  return sub;
}

Deno.serve(async request => {
  const method = request.method;
  if (method !== 'GET' && method !== 'POST') return json(405, { error: 'bad-request' });
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY) return json(413, { error: 'too-large' });

  const userId = await userOf(request);
  if (!userId) return json(401, { error: 'unauthorized', detail: 'second factor required' });

  // The function is served under /sync: the protocol paths start after it.
  const incoming = new URL(request.url);
  const path = incoming.pathname.replace(/^\/(functions\/v1\/)?sync/, '') || '/';

  if (method === 'POST' && path === '/account/delete') {
    const { error } = await admin.deleteUser(userId);
    return error ? json(500, { error: 'bad-request' }) : json(200, { deleted: true });
  }

  let body: unknown;
  if (method === 'POST') {
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { error: 'too-large' });
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      return json(400, { error: 'bad-request', detail: 'invalid JSON' });
    }
  }
  const apiRequest: ApiRequest = {
    method: method as HttpMethod,
    path: `${path}${incoming.search}`,
    token: request.headers.get('x-moni-device-token') ?? undefined,
    body,
  };
  const result = await sync.handle(apiRequest, { userId });
  return json(result.status, result.body);
});
