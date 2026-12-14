/**
 * Registers the offline service worker (generated at build time by scripts/build-pwa.mjs).
 * Production only: in development, Metro serves the files and hot reload must not be cached.
 *
 * Updates: a new version installs in the background and waits. The app then offers « Nouvelle version
 * disponible — Recharger »; on request, the waiting worker takes over and the page reloads once. Until then
 * the open page keeps the version it started with (whose files stay in the old cache): nothing breaks offline.
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let waiting: ServiceWorker | null = null;
/** Another tab already switched to the new version: this page only needs a reload. */
let controllerChanged = false;
let reloadRequested = false;

function emit() {
  for (const listener of [...listeners]) listener();
}

/** True when a new version is ready and this page should reload to use it. */
export function isUpdateAvailable(): boolean {
  return waiting !== null || controllerChanged;
}

export function subscribeUpdate(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Switches to the new version and reloads the page (once the new worker is in control). */
export function applyUpdate(): void {
  reloadRequested = true;
  if (waiting && !controllerChanged) waiting.postMessage({ type: 'SKIP_WAITING' });
  else window.location.reload();
}

function track(registration: ServiceWorkerRegistration) {
  const offer = (worker: ServiceWorker | null) => {
    // No controller yet: first installation, there is no older version on screen.
    if (!worker || !navigator.serviceWorker.controller) return;
    waiting = worker;
    emit();
  };
  offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    installing?.addEventListener('statechange', () => {
      if (installing.state === 'installed') offer(registration.waiting ?? installing);
    });
  });
  // Look for a new version when the user comes back to the tab, at most once a day (the browser also
  // checks at each page load). Fails silently offline.
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < UPDATE_CHECK_MS) return;
    lastCheck = Date.now();
    registration.update().catch(() => undefined);
  });
}

/** Shortest time between two update checks made when coming back to the tab. */
export const UPDATE_CHECK_MS = 24 * 60 * 60 * 1000;

export function registerServiceWorker(): void {
  if (__DEV__ || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const hadController = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // first installation taking control: same version, nothing to do
    if (reloadRequested) {
      reloadRequested = false;
      window.location.reload();
      return;
    }
    // Switched from another tab: offer the reload here too, without losing what is being typed.
    controllerChanged = true;
    emit();
  });
  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(track)
      .catch(() => undefined);
  };
  // Routes are loaded lazily: the page may already be fully loaded when this runs.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
