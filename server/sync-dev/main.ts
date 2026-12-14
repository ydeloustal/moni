/**
 * Starts the LOCAL development sync server: `npm run sync:server`. Loopback only, in memory only,
 * fictitious data only (docs/SYNC_PROTOTYPE.md).
 */
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { createDevSyncServer } from './handler';
import { listen } from './http';

export const DEV_SERVER_ID = 'moni-sync-dev';

async function main() {
  const port = Number(process.env.MONI_SYNC_DEV_PORT ?? 8787);
  const sync = createDevSyncServer({
    serverId: DEV_SERVER_ID,
    random: length => webcrypto.getRandomValues(new Uint8Array(length)),
    now: Date.now,
  });
  const running = await listen(sync, { port });
  console.log(`Serveur de synchro Moni (DÉVELOPPEMENT) : ${running.url}`);
  console.log(
    'Protocole en brouillon : données fictives uniquement, rien n’est écrit sur le disque.',
  );
  console.log('Arrêt : Ctrl+C');
  process.on('SIGINT', () => {
    void running.close().then(() => process.exit(0));
  });
}

void main();
