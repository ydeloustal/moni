/** The authenticator app (TOTP): set up once, then asked at every new sign-in. */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { AppText, Banner, Button, Card, Stack, TextField } from '@/components';
import { QrCode } from '@/features/transfer/components/QrCode';
import { space } from '@/theme';
import {
  finishTotpSetup,
  signOut,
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

export function TotpSetup({ email, onStep }: { email: string; onStep: (step: AuthStep) => void }) {
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    void run(() => startTotpSetup()).then(value => value && setEnrollment(value));
  }, [run]);

  return (
    <Card
      title="Double authentification"
      subtitle={`Protège ${email} : à chaque nouvelle connexion, Moni demandera un code de ton application d’authentification (Google Authenticator, Authy, 2FAS…).`}
    >
      <Stack gap={space.md}>
        {enrollment ? (
          <>
            <AppText tone="ink2">
              1. Ajoute Moni dans ton application en scannant ce QR code :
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
              step => step && onStep(step),
            )
          }
        />
        <Button
          kind="ghost"
          label="Annuler et se déconnecter"
          onPress={() => void run(() => signOut()).then(() => onStep({ kind: 'signed-out' }))}
        />
      </Stack>
    </Card>
  );
}

export function TotpCode({ email, onStep }: { email: string; onStep: (step: AuthStep) => void }) {
  const [code, setCode] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Card
      title="Code de vérification"
      subtitle={`Ouvre ton application d’authentification pour ${email}.`}
    >
      <Stack gap={space.md}>
        <CodeField code={code} onChange={setCode} />
        {error ? <Banner tone="bad" title={error} /> : null}
        <Button
          kind="primary"
          label="Vérifier"
          busy={busy}
          disabled={code.length !== 6}
          onPress={() => void run(() => verifyTotp(code)).then(step => step && onStep(step))}
          testID="totp-verify"
        />
        <Button
          kind="ghost"
          label="Se déconnecter"
          onPress={() => void run(() => signOut()).then(() => onStep({ kind: 'signed-out' }))}
        />
      </Stack>
    </Card>
  );
}
