/**
 * Signed in: the sync sets itself up (account created on the first device, password or request to another
 * device on a new one), then runs on its own. This panel only shows what needs the user: a recovery code to
 * note, a new device to allow, a way to bring the key to this device. The rest is in Security.
 */
import { restartAccountSync } from '../sync/accountSync';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  AppText,
  Banner,
  Button,
  Card,
  Divider,
  ListRow,
  LoadingState,
  Stack,
  useConfirm,
} from '@/components';
import { QrScanner } from '@/features/transfer/components/QrScanner';
import { space } from '@/theme';
import type { AuthStep } from '../services/authService';
import {
  approvePairing,
  deleteAccount,
  setUpSync,
  signOutAndForget,
  syncStatus,
  type SyncSetup,
} from '../services/syncService';
import { DeviceRequestsCard } from './DeviceRequestsCard';
import { JoinCard } from './JoinCard';
import { RecoveryCodeCard } from './RecoveryCodeCard';
import { describeError, useAction } from './useAction';

export function SyncPanel({ email, onStep }: { email: string; onStep: (step: AuthStep) => void }) {
  const [setup, setSetup] = useState<SyncSetup | null>(null);
  const [devices, setDevices] = useState<number | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const { error, run } = useAction();
  const confirm = useConfirm();

  const [round, setRound] = useState(0);
  const [setupError, setSetupError] = useState<string | null>(null);
  const start = useCallback(() => {
    setSetupError(null);
    setRound(r => r + 1);
  }, []);

  // Runs at mount and after each change (joined, device added): links this device when it can.
  useEffect(() => {
    let alive = true;
    setUpSync()
      .then(async result => {
        if (!alive) return;
        setSetup(result);
        if (result.kind !== 'ready') return;
        // This device may have just been linked: the automatic sync starts over at once.
        restartAccountSync();
        if (result.recoveryCode) setRecoveryCode(result.recoveryCode);
        const status = await syncStatus().catch(() => null);
        if (alive && status?.linked) setDevices(status.devices);
      })
      .catch(failure => alive && setSetupError(describeError(failure)));
    return () => {
      alive = false;
    };
  }, [round]);

  const joined = useCallback(
    (result: { recoveryCode?: string }) => {
      if (result.recoveryCode) setRecoveryCode(result.recoveryCode);
      start();
    },
    [start],
  );

  async function signOut() {
    const ok = await confirm({
      title: 'Se déconnecter ?',
      message:
        'Cet appareil quitte la synchronisation. Ton budget reste ici ; tes autres appareils ne sont pas touchés. Pour revenir, il faudra ton mot de passe, un autre appareil connecté ou ton code de secours.',
      confirmLabel: 'Se déconnecter',
    });
    if (!ok) return;
    const done = await run(async () => {
      await signOutAndForget();
      return true;
    });
    if (done) onStep({ kind: 'signed-out' });
  }

  async function remove() {
    const first = await confirm({
      title: 'Supprimer ton compte Moni ?',
      message:
        'Ton compte et toutes les données synchronisées seront supprimés du serveur, pour tous tes appareils. Le budget reste sur cet appareil.',
      confirmLabel: 'Continuer',
      destructive: true,
    });
    if (!first) return;
    const second = await confirm({
      title: 'Dernière confirmation',
      message: 'Cette suppression est définitive.',
      confirmLabel: 'Supprimer mon compte',
      destructive: true,
    });
    if (!second) return;
    const done = await run(async () => {
      await deleteAccount();
      await signOutAndForget();
      return true;
    });
    if (done) onStep({ kind: 'signed-out' });
  }

  let body;
  if (recoveryCode) {
    body = <RecoveryCodeCard code={recoveryCode} onDone={() => setRecoveryCode(null)} />;
  } else if (!setup) {
    body = setupError ? (
      <>
        <Banner tone="bad" title={setupError} />
        <Button label="Réessayer" onPress={start} />
      </>
    ) : (
      <LoadingState label="Préparation de la synchronisation…" />
    );
  } else if (setup.kind === 'needs-device') {
    body = <JoinCard email={email} passwordAccount={setup.passwordAccount} onJoined={joined} />;
  } else {
    body = (
      <>
        <Card
          title="Synchronisation activée"
          subtitle={
            devices
              ? `Ton budget est chiffré sur tes ${devices > 1 ? `${devices} appareils` : 'appareils'} et se synchronise tout seul.`
              : 'Ton budget est chiffré sur tes appareils et se synchronise tout seul.'
          }
        >
          <ListRow
            title="Sécurité et appareils"
            subtitle="Appareils connectés, double authentification, mot de passe, code de secours"
            onPress={() => router.push('/security')}
          />
          <Divider />
          <QrPairing onAdded={start} />
        </Card>
        <DeviceRequestsCard onChanged={start} />
      </>
    );
  }

  return (
    <Stack gap={space.lg}>
      <Banner tone="warn" title="Bêta : n’y mets que des données d’essai.">
        <AppText variant="caption" tone="ink2">
          Le format chiffré de la synchronisation attend encore sa relecture par un spécialiste.
        </AppText>
      </Banner>
      {error ? <Banner tone="bad" title={error} /> : null}
      {body}
      <Card title="Compte" subtitle={email}>
        <Stack gap={space.sm}>
          <Button label="Se déconnecter" onPress={() => void signOut()} testID="account-sign-out" />
          <Button
            kind="danger"
            icon="trash"
            label="Supprimer mon compte"
            onPress={() => void remove()}
          />
        </Stack>
      </Card>
    </Stack>
  );
}

/** Advanced: adds a device that shows a pairing QR code (the request with a code is the usual way). */
function QrPairing({ onAdded }: { onAdded: () => void }) {
  const [scanning, setScanning] = useState(false);
  const [added, setAdded] = useState(false);
  const { error, run } = useAction();
  const confirm = useConfirm();

  async function scanned(data: string) {
    setScanning(false);
    const ok = await confirm({
      title: 'Ajouter cet appareil ?',
      message:
        'Il pourra lire et modifier ton budget synchronisé. N’accepte que si tu viens d’afficher ce code sur ton propre appareil.',
      confirmLabel: 'Ajouter',
    });
    if (!ok) return;
    if (await run(() => approvePairing(data))) {
      setAdded(true);
      onAdded();
    }
  }

  return (
    <Stack gap={space.sm}>
      {scanning ? (
        <>
          <QrScanner onScan={data => void scanned(data)} />
          <Button kind="ghost" label="Annuler" onPress={() => setScanning(false)} />
        </>
      ) : (
        <Button
          kind="ghost"
          icon="camera"
          label="Ajouter un appareil par QR code"
          onPress={() => setScanning(true)}
        />
      )}
      {added ? <Banner tone="good" title="Appareil ajouté. Il va recevoir ton budget." /> : null}
      {error ? <Banner tone="bad" title={error} /> : null}
    </Stack>
  );
}
