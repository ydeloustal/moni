/**
 * The authenticator app (TOTP), optional: turned on from the Security page, then asked at every new
 * sign-in. A 2FA recovery code replaces it when the phone is lost.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AppText, Banner, Button, Card, Stack, TextField } from '@/components';
import { QrCode } from '@/features/transfer/components/QrCode';
import { space } from '@/theme';
import {
  finishTotpSetup,
  recoverTwoFactor,
  startTotpSetup,
  verifyTotp,
  type AuthStep,
  type TotpEnrollment,
} from '../services/authService';
import { useAction } from './useAction';

function CodeField({ code, onChange }: { code: string; onChange: (code: string) => void }) {
  return (
    <TextField
      label="Code à 6 chiffres de l’application"
      value={code}
      onChangeText={text => onChange(text.replace(/\D/g, ''))}
      keyboardType="number-pad"
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
      maxLength={6}
    />
  );
}

/** Security page: adds the authenticator app; `onDone` receives the 10 recovery codes to show. */
export function TotpSetup({
  onDone,
  onCancel,
}: {
  onDone: (codes: string[]) => void;
  onCancel: () => void;
}) {
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    void run(() => startTotpSetup()).then(value => value && setEnrollment(value));
  }, [run]);

  return (
    <Stack gap={space.md}>
      {enrollment ? (
        <>
          <AppText tone="ink2">
            1. Dans ton application d’authentification (Google Authenticator, Authy, 2FAS…), ajoute
            Moni en scannant ce QR code :
          </AppText>
          <View style={{ alignItems: 'center' }}>
            <QrCode
              value={enrollment.uri}
              size={200}
              label="QR code de la double authentification"
            />
          </View>
          <AppText variant="caption" tone="muted" selectable>
            {`Ou saisis cette clé à la main : ${enrollment.secret}`}
          </AppText>
          <AppText tone="ink2">2. Saisis le code qu’elle affiche :</AppText>
          <CodeField code={code} onChange={setCode} />
        </>
      ) : null}
      {error ? <Banner tone="bad" title={error} /> : null}
      <Button
        kind="primary"
        label="Activer"
        busy={busy}
        disabled={!enrollment || code.length !== 6}
        onPress={() =>
          enrollment &&
          void run(() => finishTotpSetup(enrollment.factorId, code)).then(
            codes => codes && onDone(codes),
          )
        }
        testID="totp-enable"
      />
      <Button kind="ghost" label="Annuler" onPress={onCancel} />
    </Stack>
  );
}

/** Sign-in step for users with 2FA on: the app's code, or a recovery code when the phone is lost. */
export function TotpCode({
  email,
  onStep,
  onSignOut,
}: {
  email: string;
  onStep: (step: AuthStep) => void;
  onSignOut: () => void;
}) {
  const [code, setCode] = useState('');
  const [lost, setLost] = useState(false);
  const [recovery, setRecovery] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Card
      title="Code de vérification"
      subtitle={
        lost
          ? 'Saisis un de tes codes de récupération. La double authentification sera désactivée : tu pourras la réactiver dans Sécurité.'
          : `Ouvre ton application d’authentification pour ${email}.`
      }
    >
      <Stack gap={space.md}>
        {lost ? (
          <TextField
            label="Code de récupération"
            value={recovery}
            onChangeText={setRecovery}
            autoCapitalize="characters"
            autoCorrect={false}
          />
        ) : (
          <CodeField code={code} onChange={setCode} />
        )}
        {error ? <Banner tone="bad" title={error} /> : null}
        {lost ? (
          <Button
            kind="primary"
            label="Utiliser ce code"
            busy={busy}
            disabled={recovery.trim().length < 16}
            onPress={() =>
              void run(() => recoverTwoFactor(recovery)).then(step => step && onStep(step))
            }
            testID="totp-recover"
          />
        ) : (
          <Button
            kind="primary"
            label="Vérifier"
            busy={busy}
            disabled={code.length !== 6}
            onPress={() => void run(() => verifyTotp(code)).then(step => step && onStep(step))}
            testID="totp-verify"
          />
        )}
        <Button
          kind="ghost"
          label={lost ? 'J’ai mon application' : 'J’ai perdu mon téléphone'}
          onPress={() => setLost(!lost)}
        />
        <Button kind="ghost" label="Se déconnecter" onPress={onSignOut} />
      </Stack>
    </Card>
  );
}
