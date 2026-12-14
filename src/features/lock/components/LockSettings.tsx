import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { AppText, Button, Card, Divider, ListRow, Row, Segmented, Toggle } from '@/components';
import { AUTO_LOCK_DELAYS, autoLockLabel, type AutoLockDelay } from '../domain/pin';
import { useLockConfig } from '../hooks/useLockConfig';
import { biometricKind, type BiometricKind } from '../services/biometrics';
import {
  isBiometricsEnabled,
  lockNow,
  setAutoLockDelay,
  setBiometricsEnabled,
} from '../services/lockService';

const DELAY_OPTIONS = AUTO_LOCK_DELAYS.map(d => ({ value: d.ms as AutoLockDelay, label: d.label }));

const openPin = (mode: 'create' | 'change' | 'disable') =>
  router.push({ pathname: '/pin', params: { mode } });

/** Lock settings: optional PIN, automatic lock delay, biometrics, lock now. No required props. */
export function LockSettings() {
  const config = useLockConfig();
  const [kind, setKind] = useState<BiometricKind | null>(null);
  const [biometrics, setBiometrics] = useState(true);

  useEffect(() => {
    let alive = true;
    void Promise.all([biometricKind(), isBiometricsEnabled()]).then(([k, e]) => {
      if (!alive) return;
      setKind(k);
      setBiometrics(e);
    });
    return () => {
      alive = false;
    };
  }, []);

  const on = config?.pin ?? false;
  return (
    <Card
      title="Verrouillage par code"
      subtitle={
        config === null
          ? undefined
          : on
            ? `Moni demande ton code à l’ouverture, et ${autoLockLabel(config.delayMs)} hors de l’app.`
            : 'Désactivé : Moni s’ouvre sans code. Active-le pour protéger l’accès sur cet appareil.'
      }
    >
      <Toggle
        label="Verrouillage par code"
        hint={on ? 'Ton code actuel est demandé pour le désactiver.' : undefined}
        value={on}
        onChange={value => {
          if (config !== null) openPin(value ? 'create' : 'disable');
        }}
      />
      {config?.pin ? (
        <>
          <Divider />
          <Segmented<AutoLockDelay>
            label="Verrouiller automatiquement"
            value={config.delayMs}
            onChange={delay => void setAutoLockDelay(delay)}
            options={DELAY_OPTIONS}
            wrap
          />
          <Divider />
          <ListRow title="Changer le code" onPress={() => openPin('change')} />
          {kind ? (
            <>
              <Divider />
              <Toggle
                label="Déverrouiller avec la biométrie"
                hint="Empreinte ou visage enregistrés sur l’appareil. Le code reste toujours possible."
                value={biometrics}
                onChange={v => {
                  setBiometrics(v);
                  void setBiometricsEnabled(v);
                }}
              />
            </>
          ) : null}
          <Row style={{ justifyContent: 'flex-end' }}>
            <Button
              icon="lock"
              label="Verrouiller maintenant"
              onPress={lockNow}
              testID="lock-now"
            />
          </Row>
        </>
      ) : null}
      {Platform.OS === 'web' ? (
        <AppText variant="caption" tone="muted">
          Sur le Web, le code protège l’accès à Moni dans ce navigateur. Il ne chiffre pas les
          données enregistrées par le navigateur. Une actualisation de la page ne redemande pas le
          code avant le délai choisi ; fermer l’onglet, si.
        </AppText>
      ) : null}
    </Card>
  );
}
