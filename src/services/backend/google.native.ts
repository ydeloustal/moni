/** Native "Sign in with Google": returns Google's ID token, or null when the user cancelled. */
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { backendConfig } from './config';

let configured = false;

export const googleSignInAvailable = (): boolean => Boolean(backendConfig?.googleWebClientId);

export async function googleIdToken(): Promise<string | null> {
  if (!backendConfig?.googleWebClientId) throw new Error('Google sign-in is not configured.');
  if (!configured) {
    GoogleSignin.configure({ webClientId: backendConfig.googleWebClientId });
    configured = true;
  }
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
  if (configured) await GoogleSignin.signOut().catch(() => undefined);
}
