package expo.modules.monipasskey

import android.os.Build
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * PROTOTYPE (docs/PROTOTYPE_PASSKEY_PRF.md), not linked into the app.
 *
 * Thin bridge to Android Credential Manager. The options are WebAuthn JSON built and checked in TypeScript
 * (prototypes/passkey-prf/src/webauthnJson.ts), including `extensions.prf.eval.first`; the provider (Google
 * Password Manager, Samsung Pass, 1Password…) evaluates PRF and returns `clientExtensionResults.prf` in the
 * response JSON, which TypeScript parses. Nothing here touches the PRF secret and nothing is stored.
 */
class PasskeyException(code: String, message: String, cause: Throwable? = null) :
  CodedException(code, message, cause)

class MoniPasskeyModule : Module() {
  private val credentialManager by lazy {
    CredentialManager.create(appContext.reactContext ?: throw PasskeyException("E_NO_CONTEXT", "React context unavailable"))
  }

  override fun definition() = ModuleDefinition {
    Name("MoniPasskey")

    // Passkeys need Android 9 (API 28) and an up-to-date Google Play services (or Android 14+ providers).
    Function("isSupported") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.P }

    // Returns RegistrationResponseJSON as a string.
    AsyncFunction("create") Coroutine { requestJson: String ->
      val activity = appContext.currentActivity
        ?: throw PasskeyException("E_NO_ACTIVITY", "No foreground activity")
      try {
        val response = credentialManager.createCredential(activity, CreatePublicKeyCredentialRequest(requestJson))
        (response as? CreatePublicKeyCredentialResponse)?.registrationResponseJson
          ?: throw PasskeyException("E_CREATE", "Unexpected response type ${response.type}")
      } catch (e: CreateCredentialCancellationException) {
        throw PasskeyException("E_CANCELLED", "Cancelled by the user", e)
      } catch (e: CreateCredentialException) {
        throw PasskeyException("E_CREATE", "${e.type}: ${e.errorMessage}", e)
      }
    }

    // Returns AuthenticationResponseJSON as a string.
    AsyncFunction("get") Coroutine { requestJson: String ->
      val activity = appContext.currentActivity
        ?: throw PasskeyException("E_NO_ACTIVITY", "No foreground activity")
      try {
        val request = GetCredentialRequest(listOf(GetPublicKeyCredentialOption(requestJson)))
        val credential = credentialManager.getCredential(activity, request).credential
        (credential as? PublicKeyCredential)?.authenticationResponseJson
          ?: throw PasskeyException("E_GET", "Unexpected credential type ${credential.type}")
      } catch (e: GetCredentialCancellationException) {
        throw PasskeyException("E_CANCELLED", "Cancelled by the user", e)
      } catch (e: NoCredentialException) {
        // The passkey was deleted, or the provider holding it is not available on this device.
        throw PasskeyException("E_NO_CREDENTIAL", "No matching passkey on this device", e)
      } catch (e: GetCredentialException) {
        throw PasskeyException("E_GET", "${e.type}: ${e.errorMessage}", e)
      }
    }
  }
}
