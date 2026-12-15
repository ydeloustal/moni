/**
 * PROTOTYPE (docs/PROTOTYPE_PASSKEY_PRF.md): the round trip shared by the web page and the native test
 * screen. A fixed, fictitious account id lets two devices (or a device and a browser) meet without a server:
 * the seal is copied by hand from one to the other. Never used with real data.
 */
import { sha256 } from '@/features/sync/domain/crypto/primitives';
import { openWithPasskey, parsePasskeySeal, passkeyPrfInput, sealWithPasskey } from './passkeySeal';
import {
  creationOptionsJson,
  fromBase64Url,
  readPrfResponse,
  requestOptionsJson,
  toBase64Url,
  type PrfCredentialResult,
} from './webauthnJson';

/** "Moni-proto-prf" ‖ 0x00 ‖ 0x01: fictitious account shared by every test device. */
export const DEMO_ACCOUNT_ID: Uint8Array = Uint8Array.from([
  0x4d, 0x6f, 0x6e, 0x69, 0x2d, 0x70, 0x72, 0x6f, 0x74, 0x6f, 0x2d, 0x70, 0x72, 0x66, 0x00, 0x01,
]);

/** Short, comparable fingerprint (never the value itself): first 8 bytes of SHA-256, hex, grouped by 4. */
export function fingerprint(bytes: Uint8Array): string {
  const hex = Array.from(sha256(bytes).slice(0, 8), byte =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return hex.match(/.{4}/g)?.join(' ') ?? hex;
}

export type RandomBytes = (length: number) => Uint8Array;

export function demoCreationJson(
  rpId: string,
  random: RandomBytes,
  accountId: Uint8Array = DEMO_ACCOUNT_ID,
): string {
  return JSON.stringify(
    creationOptionsJson({
      rpId,
      rpName: 'Moni (prototype)',
      userId: random(16),
      userName: 'Moni prototype PRF',
      challenge: random(32),
      prfInput: passkeyPrfInput(accountId),
    }),
  );
}

export function demoRequestJson(
  rpId: string,
  random: RandomBytes,
  credentialIds: Uint8Array[],
  accountId: Uint8Array = DEMO_ACCOUNT_ID,
): string {
  return JSON.stringify(
    requestOptionsJson({
      rpId,
      challenge: random(32),
      credentialIds,
      prfInput: passkeyPrfInput(accountId),
    }),
  );
}

export interface DemoSealResult {
  /** base64url, to copy to the other device. */
  seal: string;
  recoveryKeyFingerprint: string;
}

/** Seals a fresh, fictitious RK with the PRF secret of `credential`. */
export function demoSeal(
  credential: PrfCredentialResult,
  random: RandomBytes,
  accountId: Uint8Array = DEMO_ACCOUNT_ID,
): DemoSealResult {
  if (!credential.prfFirst)
    throw new Error('Pas de résultat PRF : cette passkey ne permet pas de sceller');
  const recoveryKey = random(32);
  const sealed = sealWithPasskey({
    accountId,
    credentialId: credential.credentialId,
    recoveryKey,
    prfOutput: credential.prfFirst,
    nonce: random(12),
  });
  return { seal: toBase64Url(sealed), recoveryKeyFingerprint: fingerprint(recoveryKey) };
}

/** The passkey to ask for, read from a pasted seal. */
export const demoSealCredentialId = (seal: string): Uint8Array =>
  parsePasskeySeal(fromBase64Url(seal.trim())).credentialId;

/** Opens a pasted seal with an authentication response; returns the RK fingerprint. */
export function demoOpen(
  seal: string,
  response: string,
  accountId: Uint8Array = DEMO_ACCOUNT_ID,
): string {
  const credential = readPrfResponse(response);
  if (!credential.prfFirst) throw new Error('Pas de résultat PRF à l’authentification');
  return fingerprint(
    openWithPasskey(fromBase64Url(seal.trim()), { accountId, prfOutput: credential.prfFirst }),
  );
}
