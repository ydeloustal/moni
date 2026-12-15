/** Security → double authentication: optional; on, off, recovery codes. */
import { useEffect, useState } from 'react';
import { AppText, Banner, Button, Card, LoadingState, Stack, useConfirm } from '@/components';
import { space } from '@/theme';
import {
  createRecoveryCodes,
  disableTwoFactor,
  twoFactorStatus,
  type TwoFactorStatus,
} from '../services/authService';
import { MfaRecoveryCodesCard } from './RecoveryCodeCard';
import { TotpSetup } from './TotpForms';
import { describeError, useAction } from './useAction';

export function TwoFactorCard() {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [enrolling, setEnrolling] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [round, setRound] = useState(0);
  const { busy, error, setError, run } = useAction();
  const confirm = useConfirm();

  useEffect(() => {
    let alive = true;
    twoFactorStatus()
      .then(next => alive && setStatus(next))
      .catch(failure => alive && setError(describeError(failure)));
    return () => {
      alive = false;
    };
  }, [round, setError]);
  const refresh = () => setRound(r => r + 1);

  async function disable() {
    const ok = await confirm({
      title: 'Désactiver la double authentification ?',
      message:
        'Ton mot de passe suffira pour te connecter. Tes codes de récupération ne serviront plus.',
      confirmLabel: 'Désactiver',
      destructive: true,
    });
    if (!ok) return;
    if (await run(async () => (await disableTwoFactor(), true))) refresh();
  }

  async function renewCodes() {
    const ok = await confirm({
      title: 'Créer de nouveaux codes ?',
      message: 'Les anciens codes de récupération ne fonctionneront plus.',
      confirmLabel: 'Créer',
    });
    if (!ok) return;
    const fresh = await run(() => createRecoveryCodes());
    if (fresh) setCodes(fresh);
  }

  if (codes) {
    return (
      <MfaRecoveryCodesCard
        codes={codes}
        onDone={() => {
          setCodes(null);
          refresh();
        }}
      />
    );
  }

  return (
    <Card
      title="Double authentification"
      subtitle="Facultative : à chaque nouvelle connexion, Moni demande en plus un code de ton application d’authentification."
    >
      <Stack gap={space.md}>
        {!status && !error ? <LoadingState label="Chargement…" /> : null}
        {status && enrolling ? (
          <TotpSetup
            onDone={list => {
              setEnrolling(false);
              setCodes(list);
            }}
            onCancel={() => setEnrolling(false)}
          />
        ) : null}
        {status && !enrolling && !status.enabled ? (
          <Button
            kind="primary"
            label="Activer"
            onPress={() => setEnrolling(true)}
            testID="two-factor-enable"
          />
        ) : null}
        {status && !enrolling && status.enabled ? (
          <>
            <AppText tone="ink2" testID="two-factor-on">
              {status.recoveryCodesLeft > 0
                ? `Activée. ${status.recoveryCodesLeft} code${status.recoveryCodesLeft > 1 ? 's' : ''} de récupération restant${status.recoveryCodesLeft > 1 ? 's' : ''}.`
                : 'Activée, sans code de récupération : crée-en pour ne pas rester bloqué si tu perds ton téléphone.'}
            </AppText>
            {status.recoveryCodesLeft === 0 ? (
              <AppText variant="caption" tone="muted">
                Elle est désormais facultative : si tu préfères t’en passer, tu peux la désactiver.
              </AppText>
            ) : null}
            <Button label="Nouveaux codes de récupération" busy={busy} onPress={renewCodes} />
            <Button
              kind="ghost"
              label="Désactiver"
              onPress={() => void disable()}
              testID="two-factor-disable"
            />
          </>
        ) : null}
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
