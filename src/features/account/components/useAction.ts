import { useCallback, useState } from 'react';
import { AuthError } from '../services/authService';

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
      setError(
        failure instanceof AuthError
          ? failure.message
          : 'Une erreur est survenue. Vérifie ta connexion et réessaie.',
      );
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
}
