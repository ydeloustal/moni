/**
 * Security → « Mot de passe oublié », without signing out (E1): a code by email, a new password, then the
 * password seal is put back with the new password (same recovery key when this device knows it). Also the
 * way to reactivate the password sign-in on new devices after a device was removed without the password.
 */
import { useState } from 'react';
import { AppText, Banner, Button, Card, Stack, TextField } from '@/components';
import { space } from '@/theme';
import { requestPasswordReset, resetPassword, strongEnough } from '../services/authService';
import { repairPasswordLock } from '../services/syncService';
import { useAction } from './useAction';

export function ForgotPasswordCard({
  email,
  onRecoveryCode,
}: {
  email: string;
  onRecoveryCode: (code: string) => void;
}) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  async function send() {
    if (await run(async () => (await requestPasswordReset(email), true))) setSent(true);
  }

  async function reset() {
    if (!strongEnough(password)) {
      setError('10 caractères au moins, avec majuscules, minuscules et chiffres.');
      return;
    }
    const step = await run(() => resetPassword(email, code, password));
    if (!step) return;
    setCode('');
    setPassword('');
    setSent(false);
    if (step.kind !== 'signed-in') {
      setDone(
        'Saisis le code de ton application d’authentification dans Compte Moni pour terminer.',
      );
      return;
    }
    const repaired = await repairPasswordLock().catch(() => ({}) as { recoveryCode?: string });
    if (repaired.recoveryCode) onRecoveryCode(repaired.recoveryCode);
    setDone('Nouveau mot de passe enregistré. Tes prochains appareils pourront l’utiliser.');
  }

  return (
    <Card
      title="Mot de passe oublié"
      subtitle="Choisis-en un nouveau sans te déconnecter : un code t’est envoyé par e-mail."
    >
      <Stack gap={space.sm}>
        {sent ? (
          <>
            <AppText tone="ink2">{`Code envoyé à ${email}.`}</AppText>
            <TextField
              label="Code reçu par e-mail"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              autoComplete="one-time-code"
            />
            <TextField
              label="Nouveau mot de passe"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <Button
              kind="primary"
              label="Enregistrer"
              busy={busy}
              disabled={!code || !password}
              onPress={() => void reset()}
              testID="forgot-reset"
            />
          </>
        ) : (
          <Button
            label="Recevoir un code par e-mail"
            busy={busy}
            onPress={() => void send()}
            testID="forgot-send"
          />
        )}
        {done ? <Banner tone="good" title={done} /> : null}
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
