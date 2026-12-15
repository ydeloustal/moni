/**
 * The local QR transfer is for the no-account mode only (docs/ARCHITECTURE_CLES_COMPTE.md § 4.4): with a
 * Moni account signed in, the encrypted sync moves the budget between devices, and a transfer received
 * here would replace the account's budget. Settings hides the entries; this guard covers a direct link.
 */
import type { ReactNode } from 'react';
import { Banner, closeModal, LoadingState, ModalScreen } from '@/components';
import { useAccountSignedIn } from '@/features/account/useAccountSignedIn';

export function NoAccountOnly({ title, children }: { title: string; children: ReactNode }) {
  const signedIn = useAccountSignedIn();
  if (signedIn === false) return children;
  return (
    <ModalScreen title={title} onClose={() => closeModal('/settings')}>
      {signedIn === null ? (
        <LoadingState label="Chargement…" />
      ) : (
        <Banner
          tone="info"
          title="Avec un compte Moni connecté, ton budget passe d’un appareil à l’autre par la synchronisation chiffrée. Le transfert par QR code est réservé au mode sans compte."
        />
      )}
    </ModalScreen>
  );
}
