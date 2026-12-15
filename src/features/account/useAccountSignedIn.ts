/**
 * Whether a Moni account is signed in on this device: false in builds without accounts, null while the
 * session is read. Read again each time the screen comes back into focus (sign-in, sign-out elsewhere).
 *
 * Used to keep the local QR transfer for the no-account mode only: with an account, the encrypted sync
 * moves the budget between devices (docs/ARCHITECTURE_CLES_COMPTE.md § 4.4). A session that still waits for
 * its second factor counts as signed in.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { accountsEnabled } from '@/services/backend/config';
import { currentStep } from './services/authService';

export function useAccountSignedIn(): boolean | null {
  const [signedIn, setSignedIn] = useState<boolean | null>(accountsEnabled ? null : false);
  useFocusEffect(
    useCallback(() => {
      if (!accountsEnabled) return;
      let alive = true;
      currentStep()
        .then(step => alive && setSignedIn(step.kind !== 'signed-out'))
        // Session unreadable (offline refresh): treated as signed in, the QR transfer stays hidden.
        .catch(() => alive && setSignedIn(true));
      return () => {
        alive = false;
      };
    }, []),
  );
  return signedIn;
}
