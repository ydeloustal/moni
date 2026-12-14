/** Security → devices of the account, read from the signed log; any other device can be removed. */
import { useEffect, useState } from 'react';
import {
  AppText,
  Banner,
  Button,
  Card,
  Divider,
  ListRow,
  LoadingState,
  Stack,
  useConfirm,
} from '@/components';
import type { DeviceInfo } from '@/features/sync/services/syncClient';
import { space } from '@/theme';
import { listDevices, revokeDevice } from '../services/syncService';
import { describeError, useAction } from './useAction';

const ADDED_BY: Record<DeviceInfo['addedBy'], string> = {
  genesis: 'Premier appareil du compte',
  device: 'Autorisé depuis un autre appareil',
  recovery: 'Ajouté avec ton mot de passe ou ton code de secours',
};

const day = (ms: number) =>
  new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function DevicesCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [round, setRound] = useState(0);
  const { busy, error, setError, run } = useAction();
  const confirm = useConfirm();

  useEffect(() => {
    let alive = true;
    listDevices()
      .then(list => alive && setDevices(list))
      .catch(failure => alive && setError(describeError(failure)));
    return () => {
      alive = false;
    };
  }, [refreshKey, round, setError]);
  const refresh = () => setRound(r => r + 1);

  async function revoke(device: DeviceInfo) {
    const ok = await confirm({
      title: 'Retirer cet appareil ?',
      message:
        'Il ne pourra plus se synchroniser ni lire ce que tu écriras ensuite : ton budget est chiffré à nouveau avec une nouvelle clé. Ce qu’il a déjà téléchargé reste sur lui.',
      confirmLabel: 'Retirer',
      destructive: true,
    });
    if (!ok) return;
    if (await run(async () => (await revokeDevice(device.deviceId), true))) refresh();
  }

  const active = devices?.filter(d => d.active) ?? [];
  const removed = devices?.filter(d => !d.active).length ?? 0;
  return (
    <Card title="Appareils" subtitle="Les appareils qui peuvent lire ton budget synchronisé.">
      <Stack gap={space.sm}>
        {!devices && !error ? <LoadingState label="Chargement…" /> : null}
        {devices && devices.length === 0 ? (
          <AppText tone="muted">
            La synchronisation n’est pas encore active sur cet appareil.
          </AppText>
        ) : null}
        {active.map((device, index) => (
          <Stack key={device.deviceId} gap={space.xs}>
            {index > 0 ? <Divider /> : null}
            <ListRow
              title={
                device.thisDevice ? 'Cet appareil' : `Appareil ajouté le ${day(device.addedAt)}`
              }
              subtitle={`${ADDED_BY[device.addedBy]}${device.thisDevice ? ` · depuis le ${day(device.addedAt)}` : ''}`}
            />
            {device.thisDevice ? null : (
              <Button
                kind="ghost"
                label="Retirer"
                busy={busy}
                onPress={() => void revoke(device)}
                testID="device-revoke"
              />
            )}
          </Stack>
        ))}
        {removed > 0 ? (
          <AppText variant="caption" tone="muted">
            {`${removed} appareil${removed > 1 ? 's' : ''} retiré${removed > 1 ? 's' : ''}.`}
          </AppText>
        ) : null}
        {active.length > 0 ? (
          <AppText variant="caption" tone="muted">
            Un appareil inconnu ? Retire-le, change ton mot de passe et crée un nouveau code de
            secours.
          </AppText>
        ) : null}
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
