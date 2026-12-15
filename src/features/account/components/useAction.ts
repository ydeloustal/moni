import { useCallback, useState } from 'react';
import { SyncClientError } from '@/features/sync/services/syncClient';
import { AuthError } from '../services/authService';

const SYNC_MESSAGES: Partial<Record<SyncClientError['code'], string>> = {
  'wrong-recovery-code':
    'Ce code de secours ne correspond pas à ton compte. Vérifie-le et réessaie.',
  revoked: 'Cet appareil a été retiré de ton compte. Déconnecte-toi puis reconnecte-toi.',
  'already-in-account': 'Cet appareil fait déjà partie de ton compte.',
  'not-ready': 'Attends que le code s’affiche sur les deux appareils.',
  busy: 'Un autre appareil modifie ton compte en ce moment. Réessaie dans un instant.',
  'invalid-data': 'Les données reçues sont invalides. Réessaie plus tard.',
  rollback:
    'Le serveur a renvoyé une version plus ancienne : synchronisation arrêtée par sécurité.',
};

/** A failure, in a sentence for the user (never a technical detail nor a secret). */
export function describeError(failure: unknown): string {
  if (failure instanceof AuthError) return failure.message;
  if (failure instanceof SyncClientError && SYNC_MESSAGES[failure.code]) {
    return SYNC_MESSAGES[failure.code] as string;
  }
  return 'Une erreur est survenue. Vérifie ta connexion et réessaie.';
}

/** Runs one async action at a time and turns its failure into a sentence for the user. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (failure) {
      setError(describeError(failure));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
}
