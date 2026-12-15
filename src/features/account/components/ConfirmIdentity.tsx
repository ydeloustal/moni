/**
 * Confirmation before a sensitive account action (« Voir mon kit de secours », removing a device):
 * - email account: the password (checked by the caller through authSecret, never sent itself);
 * - Google-only account: the app unlock: Moni's PIN when one is set, otherwise the phone's own lock
 *   (biometrics or passcode). A device with no lock at all has nothing to check: the button confirms.
 */
import { useEffect, useState } from 'react';
import { AppText, Banner, Button, Stack, TextField } from '@/components';
import { confirmDeviceOwner } from '@/features/lock/services/biometrics';
import { checkPin, hasPin } from '@/features/lock/services/lockService';
import { space } from '@/theme';

export function ConfirmIdentity({
  passwordAccount,
  label,
  busy = false,
  onConfirmed,
  onCancel,
}: {
  passwordAccount: boolean;
  /** Label of the button that confirms (« Afficher », « Retirer »). */
  label: string;
  busy?: boolean;
  /** `password` for an email account (to check), nothing once the app unlock succeeded. */
  onConfirmed: (password?: string) => void;
  onCancel: () => void;
}) {
  const [secret, setSecret] = useState('');
  const [pin, setPinOn] = useState<boolean | null>(passwordAccount ? false : null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (passwordAccount) return;
    let alive = true;
    void hasPin()
      .catch(() => false)
      .then(on => alive && setPinOn(on));
    return () => {
      alive = false;
    };
  }, [passwordAccount]);

  async function confirm() {
    setError(null);
    if (passwordAccount) {
      onConfirmed(secret);
      return;
    }
    if (pin) {
      const result = await checkPin(secret);
      if (result.ok) onConfirmed();
      else {
        setSecret('');
        setError(
          result.waitMs > 0
            ? `Code incorrect. Réessaie dans ${Math.ceil(result.waitMs / 1000)} s.`
            : 'Code incorrect.',
        );
      }
      return;
    }
    const result = await confirmDeviceOwner('Confirmer que c’est bien toi');
    if (result === 'failed') setError('Confirmation annulée ou refusée.');
    else onConfirmed();
  }

  if (pin === null) return null;
  return (
    <Stack gap={space.sm}>
      {passwordAccount ? (
        <TextField
          label="Ton mot de passe, pour confirmer"
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
        />
      ) : pin ? (
        <TextField
          label="Ton code Moni, pour confirmer"
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          keyboardType="number-pad"
          autoComplete="off"
        />
      ) : (
        <AppText tone="ink2">
          Confirme que c’est bien toi avec le verrouillage de ton appareil.
        </AppText>
      )}
      <Button
        kind="primary"
        label={label}
        busy={busy}
        disabled={(passwordAccount || pin) && secret.length === 0}
        onPress={() => void confirm()}
        testID="identity-confirm"
      />
      <Button kind="ghost" label="Annuler" onPress={onCancel} />
      {error ? <Banner tone="bad" title={error} /> : null}
    </Stack>
  );
}
