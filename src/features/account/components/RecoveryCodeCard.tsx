/**
 * The recovery kit (the recovery code): shown after creation, renewal or replacement, and again on request
 * (« Voir mon kit de secours », after a confirmation). Moni's server never knows it; each linked device keeps
 * the key behind it in its secure storage (SYNC_PROTOCOLE § 17).
 */
import { AppText, Button, Card, Stack } from '@/components';
import { space } from '@/theme';
import { markKitNoted } from '../services/kitReminder';

export function RecoveryCodeCard({
  code,
  onDone,
  renewed = false,
}: {
  code: string;
  onDone: () => void;
  /** The code replaced an older one (device removed, older device migrated): the old one no longer works. */
  renewed?: boolean;
}) {
  return (
    <Card
      title={renewed ? 'Ton nouveau kit de secours' : 'Ton kit de secours'}
      subtitle={
        renewed
          ? 'Ton code de secours a changé : l’ancien ne fonctionne plus. Ce code permet de retrouver ton budget si tu perds tous tes appareils et ton mot de passe.'
          : 'Ce code permet de retrouver ton budget si tu perds tous tes appareils et ton mot de passe. Le serveur de Moni ne le connaît pas.'
      }
    >
      <Stack gap={space.md}>
        <AppText variant="title" selectable align="center" testID="recovery-code">
          {code
            .replace(/-/g, '')
            .match(/.{1,4}/g)
            ?.join(' ')}
        </AppText>
        <AppText variant="caption" tone="muted">
          Note-le sur papier ou dans un gestionnaire de mots de passe. Tu pourras le revoir depuis
          un appareil connecté : Réglages → Sécurité → Voir mon kit de secours.
        </AppText>
        <Button
          kind="primary"
          label="Je l’ai noté"
          onPress={() => void markKitNoted(true).then(onDone)}
          testID="recovery-code-done"
        />
      </Stack>
    </Card>
  );
}

/** The 10 two-factor recovery codes, shown once after turning 2FA on (or renewing them). */
export function MfaRecoveryCodesCard({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <Card
      title="Codes de récupération"
      subtitle="Si tu perds ton téléphone, un de ces codes remplace le code de l’application une fois, puis désactive la double authentification."
    >
      <Stack gap={space.sm}>
        {codes.map(code => (
          <AppText key={code} selectable align="center" testID="mfa-recovery-code">
            {code}
          </AppText>
        ))}
        <AppText variant="caption" tone="muted">
          Garde-les à l’abri, hors de ce téléphone. Chaque code ne sert qu’une fois.
        </AppText>
        <Button kind="primary" label="Je les ai notés" onPress={onDone} />
      </Stack>
    </Card>
  );
}
