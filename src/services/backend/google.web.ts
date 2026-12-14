/** Accounts are mobile only for now (the web app stays offline): Google sign-in does not exist here. */
export const googleSignInAvailable = (): boolean => false;

export async function googleIdToken(): Promise<string | null> {
  throw new Error('Google sign-in is not available on the web app.');
}

export async function googleSignOut(): Promise<void> {}
