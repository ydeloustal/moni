/** "Compte Moni": sign-in, second factor, then the encrypted sync. Only in builds with accounts. */
import { useEffect, useState } from 'react';
import { Banner, LoadingState, Screen } from '@/components';
import { accountsEnabled } from '@/services/backend/config';
import { SignInForms } from '../components/SignInForms';
import { SyncPanel } from '../components/SyncPanel';
import { TotpCode, TotpSetup } from '../components/TotpForms';
import { currentStep, type AuthStep } from '../services/authService';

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
  else if (step.kind === 'totp-setup') content = <TotpSetup email={step.email} onStep={setStep} />;
  else if (step.kind === 'totp-required')
    content = <TotpCode email={step.email} onStep={setStep} />;
  else content = <SyncPanel email={step.email} onStep={setStep} />;

  return <Screen>{content}</Screen>;
}
