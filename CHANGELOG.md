# Changelog

## 0.1.3

No code changes.

- Added a [website](https://secure-signer.rufixduke.ng) with a demo that runs in the browser, and linked it from the README and npm.
- Checked cancelling and lockout on a Samsung Galaxy S10 with Android 12.

## 0.1.2

No code changes.

- Both known issues in 0.1.0 came from the Android emulator. On a Samsung Galaxy S10 with Android 12, adding a fingerprint invalidates the key, and a key made with `allowDevicePasscode` signs with a fingerprint as well as the PIN or password.
- First checks on a real iPhone, an iPhone 12 Pro Max with iOS 26.0: Face ID signing, cancelling, key invalidation after adding an alternate appearance, and the passcode option all work.
- No longer marked as a pre-release.

## 0.1.1

No code changes.

- Adding a fingerprint invalidates the key on a real phone with Android 9 (Tecno Camon 12).
- Both known issues in 0.1.0 are still open for Android 11 and later, until they're checked on a real phone.

## 0.1.0

First pre-release. Not yet tested on real phones; see the known issues below.

- Create, use and delete P-256 keys in the Secure Enclave (iOS) or Android Keystore.
- Same output on both platforms: SPKI DER public keys and DER ECDSA signatures.
- Sign text or raw bytes.
- Optional device passcode fallback, off by default.
- Config plugin for the Face ID text, the Android permission and the key prefix.

Known issues, seen on an Android emulator and not yet checked on a real phone:

- Adding a fingerprint didn't invalidate an existing key.
- A key made with `allowDevicePasscode` could be unlocked with the PIN but not with a fingerprint.
