/**
 * Signed in: the sync sets itself up (account created on the first device, password or request to another
 * device on a new one), then runs on its own. This panel only shows what needs the user: a recovery code to
 * note, a new device to allow, a way to bring the key to this device. The rest is in Security.
 */
import { restartAccountSync } from '../sync/accountSync';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppText,
  Banner,
  Button,
  Card,
  Divider,
  ListRow,
  LoadingState,
  Stack,
  TextField,
  useConfirm,
} from '@/components';
import { QrScanner } from '@/features/transfer/components/QrScanner';
import { space } from '@/theme';
import type { AuthStep } from '../services/authService';
import {
  approvePairing,
  deleteAccount,
  isLastDevice,
  setUpSync,
  signOutAndForget,
  syncStatus,
  type BudgetChoice,
  type SyncSetup,
} from '../services/syncService';
import { DeviceRequestsCard } from './DeviceRequestsCard';
import { JoinCard } from './JoinCard';
import { RecoveryCodeCard } from './RecoveryCodeCard';
import { describeError, useAction } from './useAction';

export function SyncPanel({
  email,
  passwordAccount = true,
  onStep,
}: {
  email: string;
  /** Email + password account (false for Google): changes the sign-out and deletion steps. */
  passwordAccount?: boolean;
  onStep: (step: AuthStep) => void;
}) {
  const [setup, setSetup] = useState<SyncSetup | null>(null);
  const [devices, setDevices] = useState<number | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [uploadedNotice, setUploadedNotice] = useState(false);
  const { error, run } = useAction();
  const confirm = useConfirm();

  const [round, setRound] = useState(0);
  const [setupError, setSetupError] = useState<string | null>(null);
  /** The user's answer about the local budget, used by the next set-up only. */
  const choice = useRef<BudgetChoice | undefined>(undefined);
  const start = useCallback(() => {
    setSetupError(null);
    setRound(r => r + 1);
  }, []);

  // Runs at mount and after each change (joined, device added): links this device when it can.
  useEffect(() => {
    let alive = true;
    const answer = choice.current;
    choice.current = undefined;
    setUpSync(answer)
      .then(async result => {
        if (!alive) return;
        setSetup(result);
        if (result.kind !== 'ready') return;
        // This device may have just been linked: the automatic sync starts over at once.
        restartAccountSync();
        if (result.notice === 'local-budget-uploaded') setUploadedNotice(true);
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

  const choose = useCallback(
    (answer: BudgetChoice) => {
      choice.current = answer;
      setSetup(null);
      start();
    },
    [start],
  );

  /** "Cancel" on the budget question: nothing was sent, the user is signed out. */
  async function cancelSetUp() {
    const done = await run(async () => {
      await signOutAndForget();
      return true;
    });
    if (done) onStep({ kind: 'signed-out' });
  }

  async function signOut() {
    // A Google account has no password to come back with: leaving its last device loses the account's
    // budget unless the recovery code is at hand.
    const last = !passwordAccount && (await isLastDevice().catch(() => false));
    const ok = await confirm(
      last
        ? {
            title: 'Dernier appareil de ton compte',
            message:
              'Cet appareil est le seul connecté à ton compte Google Moni. Si tu te déconnectes, tes données synchronisées ne seront récupérables qu’avec ton code de secours : sans lui, elles seront perdues pour de bon. Ton budget reste sur cet appareil.',
            confirmLabel: 'Me déconnecter quand même',
            destructive: true,
          }
        : {
            title: 'Se déconnecter ?',
            message:
              'Cet appareil quitte la synchronisation. Ton budget reste ici ; tes autres appareils ne sont pas touchés. Pour revenir, il faudra ton mot de passe, un autre appareil connecté ou ton code de secours.',
            confirmLabel: 'Se déconnecter',
          },
    );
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
    // Email account: the password is asked again (next step, in the Account card).
    if (passwordAccount) {
      setDeleting(true);
      return;
    }
    await removeNow();
  }

  const [deleting, setDeleting] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');

  async function removeNow(password?: string) {
    const done = await run(async () => {
      await deleteAccount(password);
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
  } else if (setup.kind === 'needs-choice') {
    body = (
      <BudgetChoiceCard
        reason={setup.reason}
        accountExists={setup.accountExists}
        onChoose={choose}
        onCancel={() => void cancelSetUp()}
      />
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
    if (uploadedNotice) {
      body = (
        <>
          <Banner tone="info" title="Le budget de cet appareil est maintenant celui de ton compte.">
            <AppText variant="caption" tone="ink2">
              Il est chiffré sur cet appareil avant d’être envoyé, puis synchronisé avec tes autres
              appareils.
            </AppText>
          </Banner>
          {body}
        </>
      );
    }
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
          {deleting ? (
            <>
              <TextField
                label="Mot de passe, pour confirmer la suppression"
                value={deletePassword}
                onChangeText={setDeletePassword}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                textContentType="password"
              />
              <Button
                kind="danger"
                icon="trash"
                label="Supprimer définitivement"
                disabled={deletePassword.length === 0}
                onPress={() => void removeNow(deletePassword)}
                testID="account-delete-confirm"
              />
              <Button
                kind="ghost"
                label="Annuler"
                onPress={() => {
                  setDeleting(false);
                  setDeletePassword('');
                }}
              />
            </>
          ) : (
            <Button
              kind="danger"
              icon="trash"
              label="Supprimer mon compte"
              onPress={() => void remove()}
              testID="account-delete"
            />
          )}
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

/**
 * The budget on this device may not be the signed-in user's: nothing is sent until the user chooses.
 */
function BudgetChoiceCard({
  reason,
  accountExists,
  onChoose,
  onCancel,
}: {
  reason: 'other-user' | 'existing-account';
  accountExists: boolean;
  onChoose: (choice: BudgetChoice) => void;
  onCancel: () => void;
}) {
  const subtitle =
    reason === 'other-user'
      ? 'Le budget de cet appareil a été utilisé avec un autre compte Moni. Rien n’a été envoyé : que veux-tu en faire ?'
      : 'Ton compte a déjà un budget, et cet appareil en a un autre, créé sans compte. Rien n’a été envoyé : que veux-tu en faire ?';
  return (
    <Card title="Quel budget garder ?" subtitle={subtitle}>
      <Stack gap={space.sm}>
        <Button
          kind="primary"
          label="Fusionner avec mon compte"
          onPress={() => onChoose('merge')}
          testID="budget-choice-merge"
        />
        <AppText variant="caption" tone="muted">
          Les opérations de cet appareil s’ajoutent à celles de ton compte.
        </AppText>
        <Button
          label={
            accountExists ? 'Remplacer par le budget de mon compte' : 'Repartir d’un budget vide'
          }
          onPress={() => onChoose('replace')}
          testID="budget-choice-replace"
        />
        <AppText variant="caption" tone="muted">
          Le budget actuel est remplacé sur cet appareil. Une copie de sécurité en est gardée sur
          l’appareil ; fais aussi une sauvegarde (Réglages → Mes données) si tu veux le conserver.
        </AppText>
        <Button kind="ghost" label="Annuler" onPress={onCancel} testID="budget-choice-cancel" />
        <AppText variant="caption" tone="muted">
          Tu es déconnecté, rien n’est envoyé, le budget reste tel quel sur cet appareil.
        </AppText>
      </Stack>
    </Card>
  );
}
