/**
 * node:http adapter of the LOCAL development sync server. Listens on the loopback interface only: the
 * prototype must never be reachable from another machine (docs/SYNC_PROTOTYPE.md).
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ApiRequest, HttpMethod } from '@/features/sync/domain/api';
import type { DevSyncServer } from './handler';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const MAX_BODY = 24 * 1024 * 1024;

export function assertLoopback(host: string): void {
  if (!LOOPBACK.has(host)) {
    throw new Error(`The sync prototype only listens on the loopback interface, not on "${host}".`);
  }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too-large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

export interface RunningServer {
  url: string;
  close(): Promise<void>;
}

export function listen(
  sync: DevSyncServer,
  { host = '127.0.0.1', port = 8787 }: { host?: string; port?: number } = {},
): Promise<RunningServer> {
  assertLoopback(host);
  const server: Server = createServer(async (request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-moni-prototype': 'fictitious-data-only',
      });
      response.end(JSON.stringify(body));
    };
    try {
      const method = request.method;
      if (method !== 'GET' && method !== 'POST') {
        send(405, { error: 'bad-request', detail: 'method' });
        return;
      }
      const text = method === 'POST' ? await readBody(request) : '';
      let body: unknown;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        send(400, { error: 'bad-request', detail: 'JSON' });
        return;
      }
      const auth = request.headers.authorization;
      const apiRequest: ApiRequest = {
        method: method as HttpMethod,
        path: request.url ?? '/',
        token: auth?.startsWith('Bearer ') ? auth.slice(7) : undefined,
        body,
      };
      const result = await sync.handle(apiRequest);
      send(result.status, result.body);
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === 'too-large';
      send(tooLarge ? 413 : 500, { error: tooLarge ? 'too-large' : 'bad-request' });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address() as AddressInfo;
      const shown = address.family === 'IPv6' ? `[${address.address}]` : address.address;
      resolve({
        url: `http://${shown}:${address.port}`,
        close: () => new Promise(done => server.close(() => done())),
      });
    });
  });
}
