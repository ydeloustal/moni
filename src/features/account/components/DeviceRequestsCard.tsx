/**
 * On a device already in the account: "New device: allow?" for each request from a new device of the same
 * user, with the 6-digit code to compare with the other screen (SYNC_PROTOCOLE § 16). Checked every few
 * seconds while visible. Renders nothing when there is no request.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppText, Banner, Button, Card, Row, Stack, useConfirm } from '@/components';
import type { IncomingDeviceRequest } from '@/features/sync/services/syncClient';
import { space } from '@/theme';
import {
  approveDeviceRequest,
  declineDeviceRequest,
  incomingDeviceRequests,
} from '../services/syncService';
import { useAction } from './useAction';

const POLL_MS = 4000;

export function DeviceRequestsCard({ onChanged }: { onChanged?: () => void }) {
  const [requests, setRequests] = useState<IncomingDeviceRequest[]>([]);
  const [added, setAdded] = useState(false);
  const { busy, error, run } = useAction();
  const confirm = useConfirm();

  const refresh = useCallback(
    () =>
      incomingDeviceRequests()
        .then(setRequests)
        // Offline or signed out: nothing to show.
        .catch(() => undefined),
    [],
  );

  useEffect(() => {
    let alive = true;
    const poll = () =>
      incomingDeviceRequests()
        .then(list => alive && setRequests(list))
        .catch(() => undefined);
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  async function approve(request: IncomingDeviceRequest) {
    const ok = await confirm({
      title: 'Autoriser ce nouvel appareil ?',
      message: `Il pourra lire et modifier ton budget synchronisé. N’accepte que si le code ${request.code} s’affiche aussi sur ton nouvel appareil.`,
      confirmLabel: 'Autoriser',
    });
    if (!ok) return;
    const done = await run(async () => {
      await approveDeviceRequest(request.id);
      return true;
    });
    if (done) {
      setAdded(true);
      onChanged?.();
    }
    await refresh();
  }

  if (requests.length === 0) {
    return added ? <Banner tone="good" title="Appareil ajouté. Il reçoit ton budget." /> : null;
  }
  return (
    <Card
      title="Nouvel appareil : l’autoriser ?"
      subtitle="Quelqu’un (toi, normalement) se connecte à ton compte sur un autre appareil."
    >
      <Stack gap={space.md}>
        {requests.map(request => (
          <Stack key={request.id} gap={space.sm}>
            {request.code ? (
              <>
                <AppText tone="ink2">Code affiché sur le nouvel appareil :</AppText>
                <AppText variant="title" align="center" testID="incoming-code">
                  {`${request.code.slice(0, 3)} ${request.code.slice(3)}`}
                </AppText>
              </>
            ) : (
              <AppText tone="muted">En attente du nouvel appareil…</AppText>
            )}
            <Row style={{ gap: space.sm }}>
              <Button
                kind="primary"
                label="Autoriser"
                busy={busy}
                disabled={!request.code}
                onPress={() => void approve(request)}
                testID="incoming-approve"
              />
              <Button
                label="Refuser"
                onPress={() =>
                  void run(() => declineDeviceRequest(request.id)).then(() => refresh())
                }
              />
            </Row>
          </Stack>
        ))}
        <AppText variant="caption" tone="muted">
          Si les codes sont différents, ou si tu n’es pas en train d’ajouter un appareil, refuse.
        </AppText>
        {error ? <Banner tone="bad" title={error} /> : null}
      </Stack>
    </Card>
  );
}
