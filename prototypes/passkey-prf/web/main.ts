/**
 * PROTOTYPE web page (docs/PROTOTYPE_PASSKEY_PRF.md): creates a passkey with the PRF extension, evaluates it,
 * seals a fictitious RK and opens it. The same functions are exposed as `window.prfProto` for the automated
 * test (e2e.mjs, Chrome virtual authenticator). Served by serve.mjs; rpId = page host unless `?rp=` is given.
 */
import {
  DEMO_ACCOUNT_ID,
  demoCreationJson,
  demoOpen,
  demoRequestJson,
  demoSeal,
  demoSealCredentialId,
  fingerprint,
} from '../src/demo';
import { fromBase64Url, readPrfResponse, toBase64Url } from '../src/webauthnJson';

type Json = Record<string, unknown>;

const rpId = new URLSearchParams(location.search).get('rp') ?? location.hostname;
const random = (length: number): Uint8Array => crypto.getRandomValues(new Uint8Array(length));
const bytes = (value: unknown): Uint8Array => fromBase64Url(String(value));
const accountFrom = (hex?: string): Uint8Array =>
  hex ? Uint8Array.from(hex.match(/../g) ?? [], pair => parseInt(pair, 16)) : DEMO_ACCOUNT_ID;
const b64 = (buffer: ArrayBuffer | ArrayBufferView): string =>
  toBase64Url(
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
  );

/** JSON options → binary options (instead of parse*FromJSON, missing from older Safari and Firefox). */
function toCreationOptions(json: Json): PublicKeyCredentialCreationOptions {
  const user = json.user as Json;
  const prf = ((json.extensions as Json).prf as Json).eval as Json;
  return {
    ...(json as unknown as PublicKeyCredentialCreationOptions),
    challenge: bytes(json.challenge) as BufferSource,
    user: {
      ...(user as unknown as PublicKeyCredentialUserEntity),
      id: bytes(user.id) as BufferSource,
    },
    excludeCredentials: (json.excludeCredentials as Json[]).map(item => ({
      type: 'public-key',
      id: bytes(item.id) as BufferSource,
    })),
    extensions: {
      prf: { eval: { first: bytes(prf.first) as BufferSource } },
    } as AuthenticationExtensionsClientInputs,
  };
}

function toRequestOptions(json: Json): PublicKeyCredentialRequestOptions {
  const prf = ((json.extensions as Json).prf as Json).eval as Json;
  return {
    ...(json as unknown as PublicKeyCredentialRequestOptions),
    challenge: bytes(json.challenge) as BufferSource,
    allowCredentials: (json.allowCredentials as Json[]).map(item => ({
      type: 'public-key',
      id: bytes(item.id) as BufferSource,
    })),
    extensions: {
      prf: { eval: { first: bytes(prf.first) as BufferSource } },
    } as AuthenticationExtensionsClientInputs,
  };
}

/** Credential → the same JSON shape as Android and the iOS bridge. */
function toResponseJson(credential: PublicKeyCredential): string {
  const extensions = credential.getClientExtensionResults() as {
    prf?: { enabled?: boolean; results?: { first?: BufferSource } };
  };
  const prf: Json = {};
  if (extensions.prf?.enabled !== undefined) prf.enabled = extensions.prf.enabled;
  const first = extensions.prf?.results?.first;
  if (first) prf.results = { first: b64(first as ArrayBuffer | ArrayBufferView) };
  return JSON.stringify({
    id: credential.id,
    rawId: b64(credential.rawId),
    type: 'public-key',
    clientExtensionResults: extensions.prf ? { prf } : {},
  });
}

async function support() {
  const capabilities = await (
    PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<Record<string, boolean>>;
    }
  ).getClientCapabilities?.();
  return {
    webauthn: typeof PublicKeyCredential !== 'undefined',
    platformAuthenticator:
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
    /** undefined = the browser does not say (getClientCapabilities missing): only a ceremony tells. */
    prfCapability: capabilities?.['extension:prf'],
  };
}

/** Creates a passkey; seals a fictitious RK at once when the provider returns PRF at creation. */
async function create(options: { accountHex?: string } = {}) {
  const account = accountFrom(options.accountHex);
  const json = JSON.parse(demoCreationJson(rpId, random, account)) as Json;
  const credential = (await navigator.credentials.create({
    publicKey: toCreationOptions(json),
  })) as PublicKeyCredential;
  const response = toResponseJson(credential);
  const parsed = readPrfResponse(response);
  const sealed = parsed.prfFirst ? demoSeal(parsed, random, account) : null;
  return {
    credentialId: toBase64Url(parsed.credentialId),
    prfEnabled: parsed.prfEnabled,
    prfAtCreation: parsed.prfFirst ? fingerprint(parsed.prfFirst) : null,
    seal: sealed?.seal ?? null,
    recoveryKey: sealed?.recoveryKeyFingerprint ?? null,
  };
}

/**
 * Without a seal: evaluates PRF (for `credentialId`, or any discoverable passkey) and seals a new RK.
 * With a seal: asks for the passkey named in the seal and opens it.
 */
async function authenticate(
  options: { seal?: string; credentialId?: string; accountHex?: string } = {},
) {
  const account = accountFrom(options.accountHex);
  // `credentialId` wins over the seal's passkey: lets the test try to open a seal with another passkey.
  const ids = options.credentialId
    ? [fromBase64Url(options.credentialId)]
    : options.seal
      ? [demoSealCredentialId(options.seal)]
      : [];
  const json = JSON.parse(demoRequestJson(rpId, random, ids, account)) as Json;
  const credential = (await navigator.credentials.get({
    publicKey: toRequestOptions(json),
  })) as PublicKeyCredential;
  const response = toResponseJson(credential);
  const parsed = readPrfResponse(response);
  const result = {
    credentialId: toBase64Url(parsed.credentialId),
    prf: parsed.prfFirst ? fingerprint(parsed.prfFirst) : null,
    seal: options.seal ?? null,
    recoveryKey: null as string | null,
    error: null as string | null,
  };
  if (!parsed.prfFirst) return { ...result, error: 'NO_PRF' };
  if (options.seal) {
    try {
      result.recoveryKey = demoOpen(options.seal, response, account);
    } catch (error) {
      result.error = (error as Error).name;
    }
  } else {
    const sealed = demoSeal(parsed, random, account);
    result.seal = sealed.seal;
    result.recoveryKey = sealed.recoveryKeyFingerprint;
  }
  return result;
}

declare global {
  interface Window {
    prfProto: {
      rpId: string;
      support: typeof support;
      create: typeof create;
      authenticate: typeof authenticate;
    };
  }
}
window.prfProto = { rpId, support, create, authenticate };

// ----- Manual page -----
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const sealField = $('seal') as HTMLTextAreaElement;
const log = (line: string) => {
  $('log').textContent = `${new Date().toLocaleTimeString()} ${line}\n${$('log').textContent}`;
};
$('rp').textContent = rpId;
support()
  .then(s => {
    $('support').textContent =
      `WebAuthn ${s.webauthn ? 'oui' : 'non'}, authentificateur de l'appareil ${s.platformAuthenticator ? 'oui' : 'non'}, ` +
      `PRF annoncé : ${s.prfCapability === undefined ? 'inconnu (le navigateur ne le dit pas)' : s.prfCapability ? 'oui' : 'non'}`;
  })
  .catch(error => log(`Support : ${String(error)}`));

$('create').addEventListener('click', () => {
  create()
    .then(r => {
      log(
        `Passkey créée ${r.credentialId.slice(0, 8)}…, prf.enabled=${String(r.prfEnabled)}, ` +
          `PRF à la création : ${r.prfAtCreation ?? 'aucun (normal chez certains fournisseurs)'}` +
          (r.seal ? `, RK fictive scellée (empreinte ${r.recoveryKey})` : ''),
      );
      if (r.seal) sealField.value = r.seal;
    })
    .catch(error => log(`Création : ${String(error)}`));
});

$('auth').addEventListener('click', () => {
  authenticate({ seal: sealField.value.trim() || undefined })
    .then(r => {
      log(
        `Authentifié ${r.credentialId.slice(0, 8)}…, empreinte PRF ${r.prf ?? 'AUCUNE (PRF non pris en charge)'}` +
          (r.error ? `, échec : ${r.error}` : `, empreinte RK ${r.recoveryKey}`),
      );
      if (r.seal) sealField.value = r.seal;
    })
    .catch(error => log(`Authentification : ${String(error)}`));
});
