# Security

## Report a vulnerability

Please don't open a public issue. Use [**Report a vulnerability**](https://github.com/RufixDuke/react-native-secure-signer/security/advisories/new) in this repo's Security tab, which only the maintainer can see.

Include the phone model, OS version, package version and the steps to reproduce it.

## What counts

- Signing without a biometric check, or reusing one check for two signatures
- Getting the private key out of secure hardware, or a software key being accepted
- A biometric-only key that still signs after the enrolled biometrics change
- Keys, payloads or signatures being logged

One case of the third is already known: on an Android 13 emulator, a key kept signing after a new fingerprint was added. A real phone with Android 9 rejected it correctly. Results from real phones with Android 11 or later are welcome in a normal issue.

## Supported versions

Only the latest release gets fixes.
