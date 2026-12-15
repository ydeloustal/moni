/** Web: no biometric unlock (the PIN is always used). */
export type BiometricKind = 'face' | 'fingerprint' | 'iris' | 'generic';

export async function biometricKind(): Promise<BiometricKind | null> {
  return null;
}

export async function authenticateWithBiometrics(): Promise<boolean> {
  return false;
}

/** Web: no system authentication reachable from the page. */
export async function confirmDeviceOwner(
  _reason: string,
): Promise<'ok' | 'failed' | 'unavailable'> {
  return 'unavailable';
}
