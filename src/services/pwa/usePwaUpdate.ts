import { useSyncExternalStore } from 'react';
import { applyUpdate, isUpdateAvailable, subscribeUpdate } from './registerServiceWorker';

/** Web: a new version of Moni is installed and waits for a reload. Always false on iOS / Android. */
export function usePwaUpdate(): { available: boolean; reload: () => void } {
  const available = useSyncExternalStore(subscribeUpdate, isUpdateAvailable, () => false);
  return { available, reload: applyUpdate };
}
