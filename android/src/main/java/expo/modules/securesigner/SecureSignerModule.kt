package expo.modules.securesigner

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.UnrecoverableKeyException
import java.security.spec.ECGenParameterSpec

private const val KEYSTORE = "AndroidKeyStore"
private const val DEFAULT_KEY_PREFIX = "expo.modules.securesigner."
private const val KEY_PREFIX_META_DATA = "expo.modules.securesigner.KEY_PREFIX"

private const val ERR_CANCELLED = "ERR_CANCELLED"
private const val ERR_KEY_INVALIDATED = "ERR_KEY_INVALIDATED"
private const val ERR_LOCKOUT = "ERR_LOCKOUT"
private const val ERR_UNAVAILABLE = "ERR_UNAVAILABLE"

class SignOptions : Record {
  @Field
  val promptTitle: String = ""

  @Field
  val promptSubtitle: String? = null

  @Field
  val cancelLabel: String = "Cancel"
}

/**
 * A P-256 key in the Android Keystore that signs only after a strong biometric check.
 *
 * The key is created in secure hardware (StrongBox when the phone has it) and can't be
 * exported. It needs a check for every signature, made through BiometricPrompt with a
 * CryptoObject, and by default adding a fingerprint or face invalidates it.
 */
class SecureSignerModule : Module() {
  private val context: Context
    get() = appContext.reactContext
      ?: throw SecureSignerException(ERR_UNAVAILABLE, "The app context is gone")

  /** Read from the manifest, where the config plugin's `keyPrefix` option writes it. */
  private val keyPrefix: String by lazy {
    context.packageManager
      .getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
      .metaData?.getString(KEY_PREFIX_META_DATA)
      ?.takeIf { it.isNotEmpty() }
      ?: DEFAULT_KEY_PREFIX
  }

  override fun definition() = ModuleDefinition {
    Name("SecureSigner")

    Function("isAvailable") { allowPasscode: Boolean ->
      isAvailable(allowPasscode)
    }

    Function("hasKey") { alias: String ->
      keyStore().containsAlias(keyPrefix + alias)
    }

    Function("deleteKey") { alias: String ->
      deleteKey(alias)
    }

    /** Returns the public key as base64 DER SubjectPublicKeyInfo. */
    AsyncFunction("createKey") { alias: String, allowPasscode: Boolean ->
      createKey(alias, allowPasscode)
    }

    /** Shows the system prompt, then signs with ECDSA P-256 / SHA-256. Resolves with the
     *  base64 DER signature. */
    AsyncFunction("sign") { alias: String, payload: String, isBase64: Boolean, options: SignOptions, promise: Promise ->
      sign(alias, payload, isBase64, options, promise)
    }
  }

  // Availability

  /**
   * Before Android 11 the Keystore can't tie one signature to a device passcode check, so a key
   * made there is biometric-only even when the app allows the passcode.
   */
  private fun passcodeSupported() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

  private fun authenticators(allowPasscode: Boolean) =
    if (allowPasscode && passcodeSupported()) BIOMETRIC_STRONG or DEVICE_CREDENTIAL else BIOMETRIC_STRONG

  private fun isAvailable(allowPasscode: Boolean) =
    BiometricManager.from(context).canAuthenticate(authenticators(allowPasscode)) ==
      BiometricManager.BIOMETRIC_SUCCESS

  // Keys

  private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

  private fun deleteKey(alias: String) {
    try {
      val store = keyStore()
      if (store.containsAlias(keyPrefix + alias)) store.deleteEntry(keyPrefix + alias)
    } catch (e: Exception) {
      throw SecureSignerException(ERR_UNAVAILABLE, "Couldn't delete the signing key", e)
    }
  }

  private fun createKey(alias: String, allowPasscode: Boolean): String {
    // Checked before deleting, so a call that can't succeed leaves an existing key alone.
    if (!isAvailable(allowPasscode)) {
      throw SecureSignerException(ERR_UNAVAILABLE, "No strong biometrics are enrolled")
    }
    deleteKey(alias)

    try {
      val publicKey = generateKey(alias, allowPasscode)
      if (!isInSecureHardware(alias)) {
        throw SecureSignerException(ERR_UNAVAILABLE, "This phone can't keep the key in secure hardware")
      }
      return Base64.encodeToString(publicKey, Base64.NO_WRAP)
    } catch (e: Exception) {
      // Never leave behind a key that wasn't checked.
      runCatching { deleteKey(alias) }
      throw e as? SecureSignerException
        ?: SecureSignerException(ERR_UNAVAILABLE, e.message ?: "Key creation failed", e)
    }
  }

  private fun generateKey(alias: String, allowPasscode: Boolean): ByteArray {
    val hasStrongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
      context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
    if (hasStrongBox) {
      try {
        return generateKey(alias, allowPasscode, strongBox = true)
      } catch (_: ProviderException) {
        // Some phones list StrongBox but can't make this key in it (StrongBoxUnavailableException
        // is a ProviderException, and some vendors throw the plain one): use the TEE.
      }
    }
    return generateKey(alias, allowPasscode, strongBox = false)
  }

  private fun generateKey(alias: String, allowPasscode: Boolean, strongBox: Boolean): ByteArray {
    val passcode = allowPasscode && passcodeSupported()
    val builder = KeyGenParameterSpec.Builder(keyPrefix + alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setUserAuthenticationRequired(true)
      // Only a biometric-only key is tied to the enrolled biometrics. One the passcode can also
      // unlock stays usable after they change, as on iOS: whoever knows the passcode could enrol
      // a new fingerprint anyway.
      .setInvalidatedByBiometricEnrollment(!passcode)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      // 0 seconds: a check for every use, with no time window after one check.
      val types = if (passcode) {
        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
      } else {
        KeyProperties.AUTH_BIOMETRIC_STRONG
      }
      builder.setUserAuthenticationParameters(0, types)
    } else {
      // Before Android 11, -1 means the same: a biometric check for every use.
      @Suppress("DEPRECATION")
      builder.setUserAuthenticationValidityDurationSeconds(-1)
    }
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      builder.setIsStrongBoxBacked(true)
    }

    val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
    generator.initialize(builder.build())
    return generator.generateKeyPair().public.encoded
  }

  private fun keyInfo(key: PrivateKey): KeyInfo =
    KeyFactory.getInstance(key.algorithm, KEYSTORE).getKeySpec(key, KeyInfo::class.java)

  private fun isInSecureHardware(alias: String): Boolean {
    val key = keyStore().getKey(keyPrefix + alias, null) as? PrivateKey ?: return false
    val info = keyInfo(key)
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT ||
        info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
    } else {
      @Suppress("DEPRECATION")
      info.isInsideSecureHardware
    }
  }

  private fun allowsPasscode(key: PrivateKey): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
      keyInfo(key).userAuthenticationType and KeyProperties.AUTH_DEVICE_CREDENTIAL != 0

  // Signing

  private fun sign(alias: String, payload: String, isBase64: Boolean, options: SignOptions, promise: Promise) {
    val message = try {
      if (isBase64) Base64.decode(payload, Base64.DEFAULT) else payload.toByteArray(Charsets.UTF_8)
    } catch (e: IllegalArgumentException) {
      promise.reject(ERR_UNAVAILABLE, "The payload isn't valid base64", e)
      return
    }

    val signature: Signature
    val allowsPasscode: Boolean
    try {
      val key = keyStore().getKey(keyPrefix + alias, null) as? PrivateKey
      if (key == null) {
        promise.reject(ERR_KEY_INVALIDATED, "Signing key not found", null)
        return
      }
      allowsPasscode = allowsPasscode(key)
      signature = Signature.getInstance("SHA256withECDSA").apply { initSign(key) }
    } catch (e: Exception) {
      rejectKeyFailure(alias, e, promise)
      return
    }

    val activity = appContext.currentActivity as? FragmentActivity
    if (activity == null) {
      promise.reject(ERR_UNAVAILABLE, "No activity to show the biometric prompt", null)
      return
    }

    val callback = object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
        try {
          val unlocked = result.cryptoObject?.signature
            ?: throw IllegalStateException("No signature in the biometric result")
          unlocked.update(message)
          promise.resolve(Base64.encodeToString(unlocked.sign(), Base64.NO_WRAP))
        } catch (e: Exception) {
          rejectKeyFailure(alias, e, promise)
        }
      }

      override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
        val code = when (errorCode) {
          BiometricPrompt.ERROR_NEGATIVE_BUTTON,
          BiometricPrompt.ERROR_USER_CANCELED,
          BiometricPrompt.ERROR_CANCELED -> ERR_CANCELLED
          BiometricPrompt.ERROR_LOCKOUT,
          BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> ERR_LOCKOUT
          BiometricPrompt.ERROR_NO_BIOMETRICS,
          BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL -> ERR_KEY_INVALIDATED
          else -> ERR_UNAVAILABLE
        }
        promise.reject(code, errString.toString(), null)
      }
      // onAuthenticationFailed (a finger that didn't match) isn't final: the prompt stays up.
    }

    activity.runOnUiThread {
      // BiometricPrompt silently does nothing once the activity has saved its state, which would
      // leave the promise pending forever.
      if (activity.isFinishing || activity.supportFragmentManager.isStateSaved) {
        promise.reject(ERR_CANCELLED, "The app is in the background", null)
        return@runOnUiThread
      }
      try {
        val info = BiometricPrompt.PromptInfo.Builder()
          .setTitle(options.promptTitle)
          .setSubtitle(options.promptSubtitle)
          .setAllowedAuthenticators(authenticators(allowsPasscode))
          .setConfirmationRequired(false)
          // With the passcode allowed, the system shows "Use PIN" where the cancel button would be.
          .apply { if (!allowsPasscode) setNegativeButtonText(options.cancelLabel) }
          .build()
        BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
          .authenticate(info, BiometricPrompt.CryptoObject(signature))
      } catch (e: Exception) {
        promise.reject(ERR_UNAVAILABLE, e.message ?: "Couldn't show the biometric prompt", e)
      }
    }
  }

  private fun rejectKeyFailure(alias: String, e: Exception, promise: Promise) {
    // The second is what some Android versions throw once the screen lock has been removed.
    if (e is KeyPermanentlyInvalidatedException || e is UnrecoverableKeyException) {
      // This key can never sign again.
      runCatching { deleteKey(alias) }
      promise.reject(ERR_KEY_INVALIDATED, "Signing key invalidated", e)
    } else {
      promise.reject(ERR_UNAVAILABLE, e.message ?: "Signing failed", e)
    }
  }
}

private class SecureSignerException(code: String, message: String, cause: Throwable? = null) :
  CodedException(code, message, cause)
