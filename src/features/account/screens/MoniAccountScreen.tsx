/** "Compte Moni": sign-in, the second factor if turned on, then the encrypted sync. Builds with accounts only. */
import { useEffect, useState } from 'react';
import { Banner, LoadingState, Screen } from '@/components';
import { accountsEnabled } from '@/services/backend/config';
import { SignInForms } from '../components/SignInForms';
import { SyncPanel } from '../components/SyncPanel';
import { TotpCode } from '../components/TotpForms';
import { currentStep, type AuthStep } from '../services/authService';
import { signOutAndForget } from '../services/syncService';

export function MoniAccountScreen() {
  const [step, setStep] = useState<AuthStep | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!accountsEnabled) return;
    currentStep()
      .then(setStep)
      .catch(() => setFailed(true));
  }, []);

  if (!accountsEnabled) {
    return (
      <Screen>
        <Banner tone="info" title="Les comptes Moni ne sont pas disponibles dans cette version." />
      </Screen>
    );
  }

  let content;
  if (failed) content = <Banner tone="bad" title="Impossible de lire ta session. Réessaie." />;
  else if (!step) content = <LoadingState label="Chargement…" />;
  else if (step.kind === 'signed-out') content = <SignInForms onStep={setStep} />;
  else if (step.kind === 'totp-required') {
    content = (
      <TotpCode
        email={step.email}
        onStep={setStep}
        onSignOut={() =>
          void signOutAndForget()
            .catch(() => undefined)
            .then(() => setStep({ kind: 'signed-out' }))
        }
      />
    );
  } else {
    content = (
      <SyncPanel email={step.email} passwordAccount={step.passwordAccount} onStep={setStep} />
    );
  }

  return <Screen>{content}</Screen>;
}
