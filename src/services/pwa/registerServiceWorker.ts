/** iOS / Android: nothing to do (the app is installed and runs offline by nature; updates go through the stores). */
export function registerServiceWorker(): void {}

export function isUpdateAvailable(): boolean {
  return false;
}

export function subscribeUpdate(_listener: () => void): () => void {
  return () => undefined;
}

export function applyUpdate(): void {}
