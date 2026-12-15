/**
 * Security → devices of the account, read from the signed log; any other device can be removed. A removed
 * device knew the recovery key, which is replaced in the same operation: the password (email account) or
 * the app unlock (Google-only account) confirms it, and the new recovery kit is offered.
 */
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
import { ConfirmIdentity } from './ConfirmIdentity';
import { describeError, useAction } from './useAction';

const ADDED_BY: Record<DeviceInfo['addedBy'], string> = {
  genesis: 'Premier appareil du compte',
  device: 'Autorisé depuis un autre appareil',
  recovery: 'Ajouté avec ton mot de passe ou ton code de secours',
};

const day = (ms: number) =>
  new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function DevicesCard({
  refreshKey = 0,
  passwordAccount = true,
  onRecoveryCode,
}: {
  refreshKey?: number;
  /** Email account: the password confirms a removal; otherwise the app unlock. */
  passwordAccount?: boolean;
  /** The new recovery code made by a removal, to offer. */
  onRecoveryCode?: (code: string) => void;
}) {
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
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
        'Il ne pourra plus se synchroniser ni lire ce que tu écriras ensuite : ton budget est chiffré à nouveau avec une nouvelle clé, et ton code de secours est remplacé (cet appareil le connaissait). Ce qu’il a déjà téléchargé reste sur lui.',
      confirmLabel: 'Continuer',
      destructive: true,
    });
    if (ok) setRemoving(device.deviceId);
  }

  async function removeConfirmed(deviceId: string, password?: string) {
    const result = await run(() => revokeDevice(deviceId, password));
    if (!result) return;
    setRemoving(null);
    onRecoveryCode?.(result.recoveryCode);
    refresh();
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
            {device.thisDevice ? null : removing === device.deviceId ? (
              <ConfirmIdentity
                passwordAccount={passwordAccount}
                passwordOptional
                label="Retirer cet appareil"
                busy={busy}
                onConfirmed={password => void removeConfirmed(device.deviceId, password)}
                onCancel={() => setRemoving(null)}
              />
            ) : (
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
            Un appareil inconnu ? Retire-le (ton code de secours est remplacé en même temps) et
            change ton mot de passe.
          </AppText>
        ) : null}
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
