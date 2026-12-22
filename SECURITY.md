# Security

## Report a vulnerability

Please don't open a public issue. Use [**Report a vulnerability**](https://github.com/RufixDuke/react-native-secure-signer/security/advisories/new) in this repo's Security tab, which only the maintainer can see.

Include the phone model, OS version, package version and the steps to reproduce it.

## What counts

- Signing without a biometric check, or reusing one check for two signatures
- Getting the private key out of secure hardware, or a software key being accepted
- A biometric-only key that still signs after the enrolled biometrics change
- Keys, payloads or signatures being logged

Test on a real phone before reporting. An Android 13 emulator let a key keep signing after a new fingerprint was added, while real phones with Android 9 and Android 12 rejected it correctly.

## Supported versions

Only the latest release gets fixes.
