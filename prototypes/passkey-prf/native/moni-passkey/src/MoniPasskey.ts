/**
 * PROTOTYPE (docs/PROTOTYPE_PASSKEY_PRF.md): JavaScript side of the local Expo module `MoniPasskey`.
 * Takes and returns WebAuthn JSON strings (see prototypes/passkey-prf/src/webauthnJson.ts).
 */
import { requireOptionalNativeModule } from 'expo';

interface MoniPasskeyNative {
  isSupported(): boolean;
  /** PublicKeyCredentialCreationOptionsJSON → RegistrationResponseJSON. */
  create(requestJson: string): Promise<string>;
  /** PublicKeyCredentialRequestOptionsJSON → AuthenticationResponseJSON. */
  get(requestJson: string): Promise<string>;
}

// null in Expo Go and in every build where the module is not copied into modules/ (the app today).
const native = requireOptionalNativeModule<MoniPasskeyNative>('MoniPasskey');

/** Error codes: E_CANCELLED, E_NO_CREDENTIAL (Android), E_UNSUPPORTED (iOS < 18), E_CREATE, E_GET, E_FAILED. */
export const isPasskeyModuleAvailable = (): boolean => native !== null && native.isSupported();

const missing = () => Promise.reject(new Error('Module MoniPasskey absent de cette version'));

export const createPasskeyJson = (requestJson: string): Promise<string> =>
  native ? native.create(requestJson) : missing();

export const getPasskeyJson = (requestJson: string): Promise<string> =>
  native ? native.get(requestJson) : missing();
