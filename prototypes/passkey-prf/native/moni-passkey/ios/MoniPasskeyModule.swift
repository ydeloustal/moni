import AuthenticationServices
import CryptoKit
import ExpoModulesCore

/// PROTOTYPE (docs/PROTOTYPE_PASSKEY_PRF.md), not linked into the app.
///
/// Thin bridge to AuthenticationServices. It accepts the same WebAuthn JSON options as Android's Credential
/// Manager (built and tested in prototypes/passkey-prf/src/webauthnJson.ts) and answers with the same JSON
/// shape (`id`, `rawId`, `clientExtensionResults.prf`), so one TypeScript parser reads both platforms.
/// PRF needs iOS 18 (ASAuthorizationPublicKeyCredentialPRF*); the system applies the WebAuthn PRF hashing
/// to `saltInput1`, as a browser does, so the same passkey gives the same secret in Safari and in the app.
public class MoniPasskeyModule: Module {
  private var current: AnyObject?

  public func definition() -> ModuleDefinition {
    Name("MoniPasskey")

    Function("isSupported") { () -> Bool in
      if #available(iOS 18.0, *) { return true }
      return false
    }

    AsyncFunction("create") { (requestJson: String, promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.reject("E_UNSUPPORTED", "The PRF extension needs iOS 18")
        return
      }
      do {
        let options = try PasskeyJson.object(requestJson)
        let rp = try PasskeyJson.object(options["rp"])
        let user = try PasskeyJson.object(options["user"])
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
          relyingPartyIdentifier: try PasskeyJson.string(rp["id"]))
        let request = provider.createCredentialRegistrationRequest(
          challenge: try PasskeyJson.bytes(options["challenge"]),
          name: try PasskeyJson.string(user["name"]),
          userID: try PasskeyJson.bytes(user["id"]))
        request.userVerificationPreference = .required
        request.prf = .inputValues(
          ASAuthorizationPublicKeyCredentialPRFRegistrationInput.InputValues(
            saltInput1: try PasskeyJson.prfFirst(options), saltInput2: nil))
        let excluded = try PasskeyJson.credentialIds(options["excludeCredentials"])
        if !excluded.isEmpty {
          request.excludedCredentials = excluded.map {
            ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
          }
        }
        self.perform(request, promise: promise)
      } catch {
        promise.reject("E_OPTIONS", "Invalid options: \(error)")
      }
    }.runOnQueue(.main)

    AsyncFunction("get") { (requestJson: String, promise: Promise) in
      guard #available(iOS 18.0, *) else {
        promise.reject("E_UNSUPPORTED", "The PRF extension needs iOS 18")
        return
      }
      do {
        let options = try PasskeyJson.object(requestJson)
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
          relyingPartyIdentifier: try PasskeyJson.string(options["rpId"]))
        let request = provider.createCredentialAssertionRequest(
          challenge: try PasskeyJson.bytes(options["challenge"]))
        request.userVerificationPreference = .required
        request.allowedCredentials = try PasskeyJson.credentialIds(options["allowCredentials"]).map {
          ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
        }
        request.prf = .inputValues(
          ASAuthorizationPublicKeyCredentialPRFAssertionInput.InputValues(
            saltInput1: try PasskeyJson.prfFirst(options), saltInput2: nil),
          perCredentialInputValues: nil)
        self.perform(request, promise: promise)
      } catch {
        promise.reject("E_OPTIONS", "Invalid options: \(error)")
      }
    }.runOnQueue(.main)
  }

  @available(iOS 18.0, *)
  private func perform(_ request: ASAuthorizationRequest, promise: Promise) {
    if current != nil {
      promise.reject("E_BUSY", "A passkey request is already in progress")
      return
    }
    let call = PasskeyCall(promise: promise) { [weak self] in self?.current = nil }
    current = call
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = call
    controller.presentationContextProvider = call
    controller.performRequests()
  }
}

@available(iOS 18.0, *)
private final class PasskeyCall: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding
{
  private let promise: Promise
  private let done: () -> Void

  init(promise: Promise, done: @escaping () -> Void) {
    self.promise = promise
    self.done = done
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    return MainActor.assumeIsolated { Utilities.keyWindow() ?? ASPresentationAnchor() }
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    defer { done() }
    var prf: [String: Any] = [:]
    let credentialId: Data
    switch authorization.credential {
    case let registration as ASAuthorizationPlatformPublicKeyCredentialRegistration:
      credentialId = registration.credentialID
      if let output = registration.prf {
        prf["enabled"] = output.isSupported
        if let first = output.first { prf["results"] = ["first": PasskeyJson.base64url(first)] }
      }
    case let assertion as ASAuthorizationPlatformPublicKeyCredentialAssertion:
      credentialId = assertion.credentialID
      if let output = assertion.prf {
        let first: SymmetricKey? = output.first
        if let first { prf["results"] = ["first": PasskeyJson.base64url(first)] }
      }
    default:
      promise.reject("E_FAILED", "Unexpected credential type")
      return
    }
    let id = credentialId.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
    let extensions: [String: Any] = prf.isEmpty ? [:] : ["prf": prf]
    let response: [String: Any] = [
      "id": id, "rawId": id, "type": "public-key", "clientExtensionResults": extensions,
    ]
    do {
      let data = try JSONSerialization.data(withJSONObject: response)
      promise.resolve(String(decoding: data, as: UTF8.self))
    } catch {
      promise.reject("E_FAILED", "Cannot encode the response")
    }
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    defer { done() }
    if let error = error as? ASAuthorizationError, error.code == .canceled {
      // Also what iOS returns when no allowed passkey exists on this device (deleted, other ecosystem).
      promise.reject("E_CANCELLED", "Cancelled, or no matching passkey on this device")
    } else {
      promise.reject("E_FAILED", error.localizedDescription)
    }
  }
}

/// Minimal reading of the WebAuthn JSON options (binary values are base64url).
private enum PasskeyJson {
  struct Invalid: Error, CustomStringConvertible {
    let description: String
  }

  static func object(_ value: Any?) throws -> [String: Any] {
    if let text = value as? String {
      let parsed = try JSONSerialization.jsonObject(with: Data(text.utf8))
      guard let object = parsed as? [String: Any] else { throw Invalid(description: "not an object") }
      return object
    }
    guard let object = value as? [String: Any] else { throw Invalid(description: "not an object") }
    return object
  }

  static func string(_ value: Any?) throws -> String {
    guard let text = value as? String, !text.isEmpty else { throw Invalid(description: "missing string") }
    return text
  }

  static func bytes(_ value: Any?) throws -> Data {
    var text = try string(value).replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    while text.count % 4 != 0 { text += "=" }
    guard let data = Data(base64Encoded: text) else { throw Invalid(description: "bad base64url") }
    return data
  }

  static func credentialIds(_ value: Any?) throws -> [Data] {
    guard let list = value as? [[String: Any]] else { return [] }
    return try list.map { try bytes($0["id"]) }
  }

  static func prfFirst(_ options: [String: Any]) throws -> Data {
    let extensions = try object(options["extensions"])
    let prf = try object(extensions["prf"])
    let eval = try object(prf["eval"])
    return try bytes(eval["first"])
  }

  static func base64url(_ key: SymmetricKey) -> String {
    return key.withUnsafeBytes { Data($0) }.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}
