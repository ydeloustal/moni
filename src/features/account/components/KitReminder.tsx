/**
 * Google-only account (no password lock): an insistent, non-blocking reminder to note the recovery kit,
 * shown until « Je l'ai noté » was pressed for the current kit (M3). Without it, losing every device loses
 * the synced budget.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppText, Banner, Button } from '@/components';
import { isKitNoted } from '../services/kitReminder';

export function KitReminder({
  refreshKey = 0,
  onShow,
}: {
  refreshKey?: unknown;
  onShow?: () => void;
}) {
  const [noted, setNoted] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void isKitNoted().then(value => alive && setNoted(value));
    return () => {
      alive = false;
    };
  }, [refreshKey]);
  if (noted !== false) return null;
  return (
    <Banner
      tone="warn"
      title="Note ton kit de secours"
      action={
        <Button
          kind="secondary"
          label="Voir mon kit de secours"
          onPress={onShow ?? (() => router.push('/security'))}
          testID="kit-reminder-show"
        />
      }
    >
      <AppText variant="caption" tone="ink2">
        Ton compte Google n’a pas de mot de passe Moni : si tu perds tous tes appareils, seul ce
        code permet de retrouver ton budget synchronisé.
      </AppText>
    </Banner>
  );
}
