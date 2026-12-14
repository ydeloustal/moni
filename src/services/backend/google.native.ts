/**
 * Native "Sign in with Google": returns Google's ID token, or null when the user cancelled.
 * The native module is loaded on first use only: the app starts even where it is missing (Expo Go,
 * builds without accounts).
 */
import { backendConfig } from './config';

type GoogleModule = typeof import('@react-native-google-signin/google-signin');

let google: GoogleModule | null = null;

function load(): GoogleModule {
  if (!google) {
    if (!backendConfig?.googleWebClientId) throw new Error('Google sign-in is not configured.');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    google = require('@react-native-google-signin/google-signin') as GoogleModule;
    google.GoogleSignin.configure({ webClientId: backendConfig.googleWebClientId });
  }
  return google;
}

export const googleSignInAvailable = (): boolean => Boolean(backendConfig?.googleWebClientId);

export async function googleIdToken(): Promise<string | null> {
  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = load();
  try {
    await GoogleSignin.hasPlayServices();
    const response = await GoogleSignin.signIn();
    if (!isSuccessResponse(response)) return null;
    return response.data.idToken;
  } catch (error) {
    if (isErrorWithCode(error) && error.code === statusCodes.IN_PROGRESS) return null;
    throw error;
  }
}

/** Forgets the Google account chosen in the app, so the next sign-in asks again. */
export async function googleSignOut(): Promise<void> {
  if (google) await google.GoogleSignin.signOut().catch(() => undefined);
}
