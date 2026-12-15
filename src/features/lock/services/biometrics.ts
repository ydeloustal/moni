/** Platform entry point: Metro picks biometrics.native.ts or biometrics.web.ts. */
export {
  authenticateWithBiometrics,
  biometricKind,
  confirmDeviceOwner,
  type BiometricKind,
} from './biometrics.native';
