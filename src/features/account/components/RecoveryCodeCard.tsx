/** A recovery code shown once (creation, renewal): it is never stored, nor shown again. */
import { AppText, Button, Card, Stack } from '@/components';
import { space } from '@/theme';

export function RecoveryCodeCard({ code, onDone }: { code: string; onDone: () => void }) {
  return (
    <Card
      title="Ton code de secours"
      subtitle="Il permet de retrouver ton budget si tu perds tous tes appareils et ton mot de passe. Moni ne le connaît pas et ne pourra jamais te le redonner."
    >
      <Stack gap={space.md}>
        <AppText variant="title" selectable align="center" testID="recovery-code">
          {code
            .replace(/-/g, '')
            .match(/.{1,4}/g)
            ?.join(' ')}
        </AppText>
        <AppText variant="caption" tone="muted">
          Note-le sur papier ou dans un gestionnaire de mots de passe. Il ne sera plus affiché.
        </AppText>
        <Button kind="primary" label="Je l’ai noté" onPress={onDone} testID="recovery-code-done" />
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
