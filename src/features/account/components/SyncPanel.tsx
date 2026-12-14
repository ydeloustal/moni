/** Signed in: activate the sync, join it from a new device, sync, add a device, delete the account. */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  AppText,
  Banner,
  Button,
  Card,
  Checkbox,
  Divider,
  LoadingState,
  Row,
  Stack,
  TextField,
  useConfirm,
} from '@/components';
import { QrCode } from '@/features/transfer/components/QrCode';
import { QrScanner } from '@/features/transfer/components/QrScanner';
import { space } from '@/theme';
import { signOut, type AuthStep } from '../services/authService';
import {
  approvePairing,
  completePairing,
  createPairingOffer,
  deleteAccount,
  enableSync,
  restoreWithCode,
  syncNow,
  syncStatus,
  type SyncOutcome,
  type SyncStatus,
} from '../services/syncService';
import { useAction } from './useAction';

export function SyncPanel({ email, onStep }: { email: string; onStep: (step: AuthStep) => void }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const confirm = useConfirm();

  const refresh = useCallback(async () => {
    const next = await run(() => syncStatus());
    if (next) setStatus(next);
  }, [run]);

  useEffect(() => {
    let alive = true;
    void syncStatus()
      .then(next => alive && setStatus(next))
      .catch(() => alive && void refresh());
    return () => {
      alive = false;
    };
  }, [refresh]);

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
      await signOut();
      return true;
    });
    if (done) onStep({ kind: 'signed-out' });
  }

  let body;
  if (recoveryCode) {
    body = <RecoveryCodeCard code={recoveryCode} onDone={() => setRecoveryCode(null)} />;
  } else if (!status) {
    body = error ? null : <LoadingState label="Connexion au compte…" />;
  } else if (status.linked) {
    body = <LinkedCard devices={status.devices} onChanged={refresh} />;
  } else if (!status.accountOnServer) {
    body = (
      <Card
        title="Activer la synchronisation"
        subtitle="Ton budget actuel est chiffré sur cet appareil, puis envoyé. Seuls tes appareils peuvent le lire."
      >
        <Button
          kind="primary"
          label="Activer"
          busy={busy}
          onPress={() =>
            void run(() => enableSync()).then(result => {
              if (!result) return;
              setRecoveryCode(result.recoveryCode);
              void refresh();
            })
          }
          testID="sync-enable"
        />
      </Card>
    );
  } else {
    body = <JoinCard onJoined={refresh} />;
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
          <Button
            label="Se déconnecter"
            onPress={() => void run(() => signOut()).then(() => onStep({ kind: 'signed-out' }))}
          />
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

function RecoveryCodeCard({ code, onDone }: { code: string; onDone: () => void }) {
  const [noted, setNoted] = useState(false);
  return (
    <Card
      title="Ton code de secours"
      subtitle="Il permet de retrouver ton budget si tu perds tous tes appareils. Moni ne le connaît pas et ne pourra jamais te le redonner."
    >
      <Stack gap={space.md}>
        <AppText variant="title" selectable align="center" testID="recovery-code">
          {code.match(/.{1,4}/g)?.join(' ')}
        </AppText>
        <AppText variant="caption" tone="muted">
          Note-le sur papier ou dans un gestionnaire de mots de passe. Sans lui, et sans autre
          appareil connecté, tes données synchronisées seraient perdues.
        </AppText>
        <Row style={{ alignItems: 'center', gap: space.sm }}>
          <Checkbox label="J’ai noté mon code de secours" checked={noted} onChange={setNoted} />
          <AppText tone="ink2">J’ai noté mon code de secours</AppText>
        </Row>
        <Button kind="primary" label="Terminé" disabled={!noted} onPress={onDone} />
      </Stack>
    </Card>
  );
}

function JoinCard({ onJoined }: { onJoined: () => void }) {
  const [mode, setMode] = useState<'choose' | 'code' | 'qr'>('choose');
  const [code, setCode] = useState('');
  const [offer, setOffer] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (mode !== 'qr') return;
    let alive = true;
    void run(() => createPairingOffer()).then(value => alive && value && setOffer(value));
    // Waits for the other device's approval.
    const timer = setInterval(() => {
      void completePairing()
        .then(result => {
          if (alive && result === 'paired') onJoined();
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [mode, run, onJoined]);

  return (
    <Card
      title="Retrouver ton budget"
      subtitle="Ton compte est déjà synchronisé sur un autre appareil. Pour lire ses données, cet appareil a besoin de la clé."
    >
      <Stack gap={space.md}>
        {mode === 'choose' ? (
          <>
            <Button
              kind="primary"
              label="J’ai un autre appareil connecté"
              onPress={() => setMode('qr')}
            />
            <Button label="J’ai mon code de secours" onPress={() => setMode('code')} />
            <AppText variant="caption" tone="muted">
              Le budget de cet appareil sera fusionné avec celui du compte.
            </AppText>
          </>
        ) : null}
        {mode === 'code' ? (
          <>
            <TextField
              label="Code de secours"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <Button
              kind="primary"
              label="Restaurer"
              busy={busy}
              onPress={() => void run(() => restoreWithCode(code)).then(() => onJoined())}
              testID="sync-restore"
            />
          </>
        ) : null}
        {mode === 'qr' ? (
          <>
            <AppText tone="ink2">
              Sur ton autre appareil : Réglages → Compte Moni → Ajouter un appareil, puis scanne ce
              code.
            </AppText>
            <View style={{ alignItems: 'center' }}>
              {offer ? <QrCode value={offer} size={240} label="QR code d’appairage" /> : null}
            </View>
            <LoadingState label="En attente de l’autre appareil…" />
          </>
        ) : null}
        {error ? <Banner tone="bad" title={error} /> : null}
        {mode !== 'choose' ? (
          <Button kind="ghost" label="Retour" onPress={() => setMode('choose')} />
        ) : null}
      </Stack>
    </Card>
  );
}

function LinkedCard({ devices, onChanged }: { devices: number; onChanged: () => void }) {
  const [last, setLast] = useState<SyncOutcome | null>(null);
  const [scanning, setScanning] = useState(false);
  const [added, setAdded] = useState(false);
  const { busy, error, run } = useAction();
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
    const done = await run(() => approvePairing(data));
    if (done) {
      setAdded(true);
      onChanged();
    }
  }

  return (
    <Card
      title="Synchronisation activée"
      subtitle={`${devices} appareil${devices > 1 ? 's' : ''} connecté${devices > 1 ? 's' : ''}.`}
    >
      <Stack gap={space.md}>
        <Button
          kind="primary"
          icon="repeat"
          label="Synchroniser maintenant"
          busy={busy}
          onPress={() => void run(() => syncNow()).then(result => result && setLast(result))}
          testID="sync-now"
        />
        {last ? (
          <Banner
            tone={last.conflicts > 0 ? 'warn' : 'good'}
            title={
              last.conflicts > 0
                ? `${last.conflicts} modification${last.conflicts > 1 ? 's' : ''} en conflit : la version du compte a été gardée.`
                : 'Ton budget est à jour.'
            }
          />
        ) : null}
        <Divider />
        {scanning ? (
          <>
            <QrScanner onScan={data => void scanned(data)} />
            <Button kind="ghost" label="Annuler" onPress={() => setScanning(false)} />
          </>
        ) : (
          <Button icon="camera" label="Ajouter un appareil" onPress={() => setScanning(true)} />
        )}
        {added ? <Banner tone="good" title="Appareil ajouté. Il va recevoir ton budget." /> : null}
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
