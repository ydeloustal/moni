/**
 * Scripted run of the sync prototype with two simulated devices and a FICTITIOUS budget:
 * `npm run sync:demo` (starts its own server on a free loopback port), or
 * `MONI_SYNC_DEV_URL=http://127.0.0.1:8787 npm run sync:demo` against `npm run sync:server`.
 */
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { utf8 } from '@/features/sync/domain/crypto/bytes';
import { decodeBinary } from '@/features/sync/domain/api';
import { createSyncClient, DRAFT_PROTOCOL_ACK } from '@/features/sync/services/syncClient';
import { memorySyncStore } from '@/features/sync/services/syncStore';
import { same } from '@/features/sync/domain/merge';
import { FICTITIOUS_MARKER, fictitiousBudget, fictitiousTx } from './fictitiousBudget';
import { createDevSyncServer, storeContains, type DevSyncServer } from './handler';
import { listen } from './http';
import { httpTransport } from './httpTransport';

const SERVER_ID = 'moni-sync-dev';
const TODAY = new Date().toISOString().slice(0, 10);
const random = (length: number) => webcrypto.getRandomValues(new Uint8Array(length));
const step = (text: string) => console.log(`• ${text}`);

async function main() {
  console.log('Prototype de synchronisation Moni : données FICTIVES, protocole en brouillon.\n');
  let local: DevSyncServer | null = null;
  let url = process.env.MONI_SYNC_DEV_URL;
  let close = async () => {};
  if (!url) {
    local = createDevSyncServer({ serverId: SERVER_ID, random, now: Date.now });
    const running = await listen(local, { port: 0 });
    url = running.url;
    close = running.close;
  }
  console.log(`Serveur de développement : ${url}\n`);

  const device = () =>
    createSyncClient({
      transport: httpTransport(url as string),
      store: memorySyncStore(),
      serverId: SERVER_ID,
      random,
      now: Date.now,
      acknowledge: DRAFT_PROTOCOL_ACK,
    });
  const phone = device();
  const tablet = device();

  const budget = fictitiousBudget(TODAY);
  const created = await phone.createAccount(budget);
  step(
    `Téléphone : compte Moni créé (${created.accountId.slice(0, 8)}…), sans e-mail ni mot de passe.`,
  );
  step(
    `Téléphone : code de secours affiché une seule fois (${created.recoveryCode.replace(/-/g, '').length} caractères, ` +
      `${created.recoveryCode.slice(0, 9)}…), jamais envoyé au serveur.`,
  );

  const offer = await tablet.createPairingOffer();
  step(
    `Tablette : QR d'appairage de ${decodeBinary(offer, 'offer').length} octets (clés publiques + secret).`,
  );
  const before = await tablet.completePairing();
  step(`Tablette : avant l'approbation → ${before === 'waiting' ? 'en attente' : before}.`);
  await phone.approvePairing(offer);
  step(
    'Téléphone : appareil approuvé (déclaration signée, clé de données chiffrée pour la tablette).',
  );
  const after = await tablet.completePairing();
  step(
    `Tablette : ${after === 'paired' ? 'reliée au compte' : after} (confirmation d'appairage vérifiée).`,
  );

  const first = await tablet.sync(null, TODAY);
  step(
    `Tablette : version ${first.version} reçue et déchiffrée : ${first.state.rules.length} récurrences, ` +
      `${first.state.txs.length} opération.`,
  );

  const tabletEdit = {
    ...first.state,
    txs: [...first.state.txs, fictitiousTx('t-cine', 'Cinéma', 1800, TODAY)],
  };
  const sent = await tablet.sync(tabletEdit, TODAY);
  step(`Tablette : ajoute « Cinéma ${FICTITIOUS_MARKER} » → version ${sent.version} envoyée.`);

  const phoneEdit = {
    ...budget,
    rules: budget.rules.map(r => (r.id === 'f-loyer' ? { ...r, amount: r.amount + 1000 } : r)),
  };
  const merged = await phone.sync(phoneEdit, TODAY);
  step(
    `Téléphone : loyer modifié hors ligne → reçoit la version ${merged.version - 1}, fusionne ` +
      `(${merged.conflicts.length} conflit), envoie la version ${merged.version}.`,
  );

  const last = await tablet.sync(sent.state, TODAY);
  step(`Tablette : reçoit la version ${last.version}.`);

  const converged = same(last.state, merged.state);
  console.log(`\n${converged ? '✔' : '✘'} Les deux appareils ont le même budget.`);
  const status = await tablet.status();
  if (status.linked)
    console.log(`✔ Appareils du compte : ${status.devices.length}, époque ${status.epoch}.`);
  if (local) {
    const account = [...local.store.accounts.values()][0];
    const leaked = storeContains(local.store, utf8(FICTITIOUS_MARKER));
    console.log(
      `${leaked ? '✘' : '✔'} Le serveur ne garde rien en clair : « ${FICTITIOUS_MARKER} » ` +
        `${leaked ? 'TROUVÉ' : 'introuvable'} dans ses ${account.log.length} déclarations, ` +
        `${account.wraps.length} enveloppes de clé et ${account.versions.size} versions chiffrées.`,
    );
  }
  await close();
  if (!converged) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
