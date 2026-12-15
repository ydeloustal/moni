/* eslint-disable no-console */
/**
 * Serves the prototype page on http://localhost:<port>/ (WebAuthn accepts localhost as a secure context).
 * Loopback only, static files only. Usage: node prototypes/passkey-prf/web/serve.mjs [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The bundle lives outside the repository (see build.mjs).
const bundle = path.join(os.tmpdir(), 'moni-passkey-prf', 'main.js');
const files = {
  '/': [path.join(here, 'index.html'), 'text/html; charset=utf-8'],
  '/index.html': [path.join(here, 'index.html'), 'text/html; charset=utf-8'],
  '/dist/main.js': [bundle, 'text/javascript; charset=utf-8'],
};

export function startServer(port = 0) {
  const server = createServer(async (request, response) => {
    const entry = files[new URL(request.url ?? '/', 'http://localhost').pathname];
    if (!entry) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(entry[0]);
      response.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' }).end(body);
    } catch {
      response.writeHead(500).end('Run build.mjs first');
    }
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startServer(Number(process.argv[2] ?? 8765));
  console.log(`http://localhost:${server.address().port}/`);
}
