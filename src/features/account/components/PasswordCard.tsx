/** Security → change the password (email accounts): the recovery key is sealed again with the new one. */
import { useState } from 'react';
import { Banner, Button, Card, Stack, TextField } from '@/components';
import { space } from '@/theme';
import { changePassword, ReauthenticationNeeded } from '../services/authService';
import { resealAfterPasswordChange } from '../services/syncService';
import { describeError } from './useAction';

export function PasswordCard({ onRecoveryCode }: { onRecoveryCode: (code: string) => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [nonce, setNonce] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(
    null,
  );

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      const keys = await changePassword(current, next, nonce ?? undefined);
      setCurrent('');
      setNext('');
      setNonce(null);
      const sealed = await resealAfterPasswordChange(keys.oldWrapKey, keys.newWrapKey).catch(
        () => ({ recoveryCode: undefined, failed: true }),
      );
      if ('failed' in sealed) {
        setMessage({
          tone: 'info',
          text: 'Mot de passe changé. La synchronisation s’y adaptera à ta prochaine connexion.',
        });
      } else {
        setMessage({ tone: 'good', text: 'Mot de passe changé.' });
        if (sealed.recoveryCode) onRecoveryCode(sealed.recoveryCode);
      }
    } catch (failure) {
      if (failure instanceof ReauthenticationNeeded) setNonce('');
      setMessage({
        tone: failure instanceof ReauthenticationNeeded ? 'info' : 'bad',
        text: describeError(failure),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Mot de passe" subtitle="Ton mot de passe ne quitte jamais tes appareils.">
      <Stack gap={space.md}>
        <TextField
          label="Mot de passe actuel"
          value={current}
          onChangeText={setCurrent}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
        />
        <TextField
          label="Nouveau mot de passe"
          value={next}
          onChangeText={setNext}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          textContentType="newPassword"
          hint="10 caractères au moins, majuscules, minuscules et chiffres"
        />
        {nonce !== null ? (
          <TextField
            label="Code reçu par e-mail"
            value={nonce}
            onChangeText={setNonce}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
          />
        ) : null}
        {message ? <Banner tone={message.tone} title={message.text} /> : null}
        <Button
          kind="primary"
          label="Changer le mot de passe"
          busy={busy}
          disabled={!current || !next}
          onPress={() => void submit()}
          testID="password-change"
        />
      </Stack>
    </Card>
  );
}
