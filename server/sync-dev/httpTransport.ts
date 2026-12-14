/**
 * HTTP transport for the local demo and tests only (node:http, no fetch). It lives outside src/ on purpose:
 * the app stays offline (AGENTS.md) until wiring the network is decided (docs/SYNC_PROTOTYPE.md § 4).
 */
import { request as httpRequest } from 'node:http';
import type { ApiRequest, ApiResponse } from '@/features/sync/domain/api';
import type { SyncTransport } from '@/features/sync/services/transport';

export function rawHttp(
  baseUrl: string,
  request: ApiRequest,
  rawBody?: string,
): Promise<ApiResponse & { headers: Record<string, unknown> }> {
  const url = new URL(request.path, baseUrl);
  const payload =
    rawBody ?? (request.body === undefined ? undefined : JSON.stringify(request.body));
  const headers: Record<string, string> = { accept: 'application/json' };
  if (payload !== undefined) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(Buffer.byteLength(payload));
  }
  if (request.token) headers.authorization = `Bearer ${request.token}`;
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method: request.method, headers }, incoming => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { error: 'bad-request', detail: 'invalid JSON from server' };
        }
        resolve({ status: incoming.statusCode ?? 0, body, headers: incoming.headers });
      });
      incoming.on('error', reject);
    });
    outgoing.on('error', reject);
    if (payload !== undefined) outgoing.write(payload);
    outgoing.end();
  });
}

export const httpTransport =
  (baseUrl: string): SyncTransport =>
  async request => {
    const { status, body } = await rawHttp(baseUrl, request);
    return { status, body };
  };
