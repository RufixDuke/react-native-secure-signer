import CryptoKit
import ExpoModulesCore
import LocalAuthentication
import Security

private let defaultKeyPrefix = "expo.modules.securesigner."

/// Stored as the key's label, so `sign` knows which prompt the key needs. This is only a hint
/// for the UI: the Secure Enclave enforces the key's real access rules.
private let passcodeLabel = "biometry-or-passcode"
private let biometryLabel = "biometry"

/// The fixed DER header of a P-256 SubjectPublicKeyInfo. The raw 65-byte point follows it.
private let p256SpkiHeader = Data([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01,
  0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
])

struct SignOptions: Record {
  @Field var promptTitle: String = ""
  @Field var cancelLabel: String = "Cancel"
}

/// A P-256 key that lives in the Secure Enclave and signs only after Face ID or Touch ID.
///
/// The private key is created inside the Secure Enclave and can't be exported. By default its
/// access control is `.biometryCurrentSet`, so adding or removing a face or fingerprint makes it
/// unusable. Every signature uses a new `LAContext`, so each one needs its own check.
public class SecureSignerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SecureSigner")

    Function("isAvailable") { (allowPasscode: Bool) -> Bool in
      Self.isAvailable(allowPasscode: allowPasscode)
    }

    Function("hasKey") { (alias: String) -> Bool in
      Self.findKey(alias).status == errSecSuccess
    }

    Function("deleteKey") { (alias: String) throws in
      try Self.deleteKey(alias)
    }

    /// Returns the public key as base64 DER SubjectPublicKeyInfo.
    AsyncFunction("createKey") { (alias: String, allowPasscode: Bool) throws -> String in
      // Checked before deleting, so a call that can't succeed leaves an existing key alone.
      guard Self.isAvailable(allowPasscode: allowPasscode) else {
        throw secureSignerError("ERR_UNAVAILABLE", "No Secure Enclave or no enrolled biometrics")
      }

      var error: Unmanaged<CFError>?
      guard
        let access = SecAccessControlCreateWithFlags(
          kCFAllocatorDefault,
          kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
          allowPasscode ? [.privateKeyUsage, .userPresence] : [.privateKeyUsage, .biometryCurrentSet],
          &error
        )
      else {
        throw secureSignerError("ERR_UNAVAILABLE", Self.describe(error?.takeRetainedValue()))
      }

      try Self.deleteKey(alias)

      let attributes: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [
          kSecAttrIsPermanent as String: true,
          kSecAttrApplicationTag as String: Self.tag(alias),
          kSecAttrLabel as String: allowPasscode ? passcodeLabel : biometryLabel,
          kSecAttrAccessControl as String: access,
        ] as [String: Any],
      ]

      guard let privateKey = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
        throw secureSignerError("ERR_UNAVAILABLE", Self.describe(error?.takeRetainedValue()))
      }
      guard
        let publicKey = SecKeyCopyPublicKey(privateKey),
        let point = SecKeyCopyExternalRepresentation(publicKey, &error) as Data?,
        point.count == 65
      else {
        try? Self.deleteKey(alias)
        throw secureSignerError("ERR_UNAVAILABLE", Self.describe(error?.takeRetainedValue()))
      }
      return (p256SpkiHeader + point).base64EncodedString()
    }

    /// Shows the system prompt, then signs with ECDSA P-256 / SHA-256. Resolves with the
    /// base64 DER signature.
    AsyncFunction("sign") {
      (alias: String, payload: String, isBase64: Bool, options: SignOptions, promise: Promise) in
      guard let message = isBase64 ? Data(base64Encoded: payload) : Data(payload.utf8) else {
        promise.reject("ERR_UNAVAILABLE", "The payload isn't valid base64")
        return
      }
      // An empty reason makes LocalAuthentication throw an exception that Swift can't catch.
      guard !options.promptTitle.isEmpty else {
        promise.reject("ERR_UNAVAILABLE", "promptTitle is required")
        return
      }

      let found = Self.findKey(alias)
      guard found.status != errSecItemNotFound else {
        promise.reject("ERR_KEY_INVALIDATED", "Signing key not found")
        return
      }

      let context = LAContext()
      context.localizedCancelTitle = options.cancelLabel
      context.localizedReason = options.promptTitle
      if !found.allowsPasscode {
        // An empty title hides the "Enter Password" fallback button.
        context.localizedFallbackTitle = ""
      }
      let policy: LAPolicy =
        found.allowsPasscode ? .deviceOwnerAuthentication : .deviceOwnerAuthenticationWithBiometrics

      context.evaluatePolicy(policy, localizedReason: options.promptTitle) { success, authError in
        // Ends this check, so nothing can reuse it for another signature.
        defer { context.invalidate() }

        guard success else {
          promise.reject(
            Self.errorCode(forPromptError: authError) ?? "ERR_UNAVAILABLE",
            authError?.localizedDescription ?? "Biometric check failed"
          )
          return
        }

        // The context that just passed the check unlocks the key, so there's no second prompt.
        var query = Self.keyQuery(alias)
        query[kSecReturnRef as String] = true
        query[kSecUseAuthenticationContext as String] = context

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let item else {
          // Gone, or unreadable after the enrolled faces or fingerprints changed.
          promise.reject(Self.errorCode(forKeyStatus: status), "Can't read the signing key (\(status))")
          return
        }
        let privateKey = item as! SecKey

        var error: Unmanaged<CFError>?
        guard
          let signature = SecKeyCreateSignature(
            privateKey,
            .ecdsaSignatureMessageX962SHA256,
            message as CFData,
            &error
          ) as Data?
        else {
          let failure = error?.takeRetainedValue()
          let code: String
          if let failure, CFErrorGetDomain(failure) as String == NSOSStatusErrorDomain {
            code = Self.errorCode(forKeyStatus: OSStatus(truncatingIfNeeded: CFErrorGetCode(failure)))
          } else {
            // The check passed but the key refused: an enrollment change invalidated it.
            code = Self.errorCode(forPromptError: failure) ?? "ERR_KEY_INVALIDATED"
          }
          promise.reject(code, Self.describe(failure))
          return
        }
        promise.resolve(signature.base64EncodedString())
      }
    }
  }

  // MARK: - Availability

  private static func isAvailable(allowPasscode: Bool) -> Bool {
    #if targetEnvironment(simulator)
    // The simulator only emulates the Secure Enclave in software.
    return false
    #else
    guard SecureEnclave.isAvailable else { return false }
    var error: NSError?
    let policy: LAPolicy =
      allowPasscode ? .deviceOwnerAuthentication : .deviceOwnerAuthenticationWithBiometrics
    if LAContext().canEvaluatePolicy(policy, error: &error) { return true }
    // Locked out still means biometrics are enrolled; `sign` reports the lockout.
    return (error as? LAError)?.code == .biometryLockout
    #endif
  }

  // MARK: - Errors

  /// The code for a failed prompt, or nil when `error` isn't one this package knows.
  private static func errorCode(forPromptError error: Error?) -> String? {
    switch (error as? LAError)?.code {
    case .userCancel, .appCancel, .systemCancel, .userFallback:
      return "ERR_CANCELLED"
    case .biometryLockout:
      return "ERR_LOCKOUT"
    case .authenticationFailed:
      // Too many failed scans for this prompt. The system may have locked biometrics too.
      return isLockedOut() ? "ERR_LOCKOUT" : "ERR_UNAVAILABLE"
    case .biometryNotEnrolled, .passcodeNotSet:
      // Removing every face and fingerprint, or the passcode, destroys the key for good.
      return "ERR_KEY_INVALIDATED"
    default:
      return nil
    }
  }

  /// The code for a keychain failure after the check has passed.
  private static func errorCode(forKeyStatus status: OSStatus) -> String {
    switch status {
    case errSecUserCanceled:
      return "ERR_CANCELLED"
    case errSecInteractionNotAllowed, errSecNotAvailable:
      // The phone locked in between; the key itself is fine.
      return "ERR_UNAVAILABLE"
    default:
      return "ERR_KEY_INVALIDATED"
    }
  }

  private static func isLockedOut() -> Bool {
    var error: NSError?
    let canEvaluate = LAContext().canEvaluatePolicy(
      .deviceOwnerAuthenticationWithBiometrics, error: &error)
    return !canEvaluate && (error as? LAError)?.code == .biometryLockout
  }

  private static func describe(_ error: CFError?) -> String {
    guard let error else { return "Unknown error" }
    return (error as Error).localizedDescription
  }

  // MARK: - Keychain

  /// Read from Info.plist, where the config plugin's `keyPrefix` option writes it.
  private static let keyPrefix: String = {
    let custom = Bundle.main.object(forInfoDictionaryKey: "SecureSignerKeyPrefix") as? String
    return custom.flatMap { $0.isEmpty ? nil : $0 } ?? defaultKeyPrefix
  }()

  private static func tag(_ alias: String) -> Data {
    Data((keyPrefix + alias).utf8)
  }

  private static func keyQuery(_ alias: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag(alias),
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
    ]
  }

  /// Looks a key up by its attributes only, so this never shows a prompt.
  private static func findKey(_ alias: String) -> (status: OSStatus, allowsPasscode: Bool) {
    var query = keyQuery(alias)
    query[kSecReturnAttributes as String] = true
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    let label = (item as? [String: Any])?[kSecAttrLabel as String] as? String
    return (status, label == passcodeLabel)
  }

  private static func deleteKey(_ alias: String) throws {
    let status = SecItemDelete(keyQuery(alias) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw secureSignerError("ERR_UNAVAILABLE", "Couldn't delete the signing key (\(status))")
    }
  }
}

/// An error that reaches JavaScript with `code` set, e.g. "ERR_UNAVAILABLE".
private func secureSignerError(_ code: String, _ message: String) -> Exception {
  Exception(name: "SecureSignerException", description: message, code: code)
}
