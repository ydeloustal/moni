/**
 * Security: the app lock (always), then, for a signed-in Moni account, the second factor, the devices,
 * the password and the recovery code.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Banner, Button, Card, Screen, Stack, TextField, useConfirm } from '@/components';
import { LockSettings } from '@/features/lock/components/LockSettings';
import { accountsEnabled } from '@/services/backend/config';
import { space } from '@/theme';
import { DeviceRequestsCard } from '../components/DeviceRequestsCard';
import { DevicesCard } from '../components/DevicesCard';
import { PasswordCard } from '../components/PasswordCard';
import { RecoveryCodeCard } from '../components/RecoveryCodeCard';
import { TwoFactorCard } from '../components/TwoFactorCard';
import { useAction } from '../components/useAction';
import { currentStep, type AuthStep } from '../services/authService';
import { renewRecoveryCode, syncStatus } from '../services/syncService';

export function SecurityScreen() {
  return (
    <Screen>
      <Stack gap={space.lg}>
        <LockSettings />
        {accountsEnabled ? <AccountSecurity /> : null}
      </Stack>
    </Screen>
  );
}

function AccountSecurity() {
  const [step, setStep] = useState<AuthStep | null>(null);
  const [linked, setLinked] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [devicesKey, setDevicesKey] = useState(0);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const confirm = useConfirm();

  useEffect(() => {
    let alive = true;
    void currentStep()
      .then(async next => {
        if (!alive) return;
        setStep(next);
        if (next.kind === 'signed-in') {
          const status = await syncStatus().catch(() => null);
          if (alive) setLinked(status?.linked === true);
        }
      })
      .catch(() => alive && setStep({ kind: 'signed-out' }));
    return () => {
      alive = false;
    };
  }, []);

  if (!step) return null;
  if (step.kind !== 'signed-in') {
    return (
      <Card
        title="Compte Moni"
        subtitle="Connecte-toi pour gérer tes appareils, la double authentification et ton code de secours."
      >
        <Button label="Ouvrir mon compte" onPress={() => router.push('/moni-account')} />
      </Card>
    );
  }

  async function renew() {
    const ok = await confirm({
      title: 'Créer un nouveau code de secours ?',
      message:
        'L’ancien code ne fonctionnera plus. Le nouveau ne sera affiché qu’une fois : prépare de quoi le noter.',
      confirmLabel: 'Créer',
    });
    if (!ok) return;
    const result = await run(() =>
      renewRecoveryCode(step?.kind === 'signed-in' && step.passwordAccount ? password : undefined),
    );
    if (result) {
      setPassword('');
      setRecoveryCode(result.recoveryCode);
    }
  }

  return (
    <>
      {recoveryCode ? (
        <RecoveryCodeCard code={recoveryCode} onDone={() => setRecoveryCode(null)} />
      ) : null}
      {/* The TOTP protects the password sign-in only: no option for a Google-only account. */}
      {step.passwordAccount ? <TwoFactorCard /> : null}
      <DeviceRequestsCard onChanged={() => setDevicesKey(k => k + 1)} />
      <DevicesCard refreshKey={devicesKey} />
      {step.passwordAccount ? <PasswordCard onRecoveryCode={setRecoveryCode} /> : null}
      {linked ? (
        <Card
          title="Code de secours"
          subtitle="Il permet de retrouver ton budget sans aucun de tes appareils. Perdu, ou vu par quelqu’un d’autre ? Remplace-le."
        >
          <Stack gap={space.sm}>
            {step.passwordAccount ? (
              <TextField
                label="Ton mot de passe"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                textContentType="password"
                hint="Le nouveau code reste protégé par ton mot de passe pour tes prochains appareils."
              />
            ) : null}
            <Button
              label="Créer un nouveau code de secours"
              busy={busy}
              disabled={step.passwordAccount === true && !password}
              onPress={() => void renew()}
            />
          </Stack>
          {error ? <Banner tone="bad" title={error} /> : null}
        </Card>
      ) : null}
    </>
  );
}
