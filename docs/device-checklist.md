# Device checklist

Native security behaviour can only be proven on real phones. Run this with the example app before every release, on:

- [ ] an iPhone with Face ID
- [ ] an iPhone with Touch ID
- [ ] an Android phone with StrongBox
- [ ] an Android phone without StrongBox

## On each phone

- [ ] **Create key** shows no prompt and logs a public key
- [ ] The first Face ID use shows the permission text from the config plugin, and the app doesn't crash
- [ ] **Sign and verify** shows the prompt and logs `verified: true`
- [ ] The logged key and signature verify with the README's Node and Python code
- [ ] Signing twice in a row prompts twice
- [ ] Cancelling logs `ERR_CANCELLED`
- [ ] Going to the home screen during the prompt logs `ERR_CANCELLED`
- [ ] Failing until the system locks biometrics logs `ERR_LOCKOUT`, and Available stays `true`
- [ ] With keys under both aliases, deleting one leaves the other working
- [ ] Signing after a delete logs `ERR_KEY_INVALIDATED` with no prompt
- [ ] After adding a face or fingerprint, signing logs `ERR_KEY_INVALIDATED`. Emulators can get this wrong, so only a real phone counts
- [ ] After removing all biometrics, Available is `false` and signing logs `ERR_KEY_INVALIDATED`

## With "Allow device passcode" on

- [ ] On Android 11 or later, a new key signs with biometrics (an Android 13 emulator fails this with `Key user not authenticated`)
- [ ] After failed scans, the passcode signs too, and the signature verifies
- [ ] With no biometrics enrolled, Available is `true` and the passcode signs
- [ ] After adding a face or fingerprint, the key still signs
- [ ] On Android 10 or older, the key is biometric-only

## Android security level

- [ ] The StrongBox phone's key reports `SECURITY_LEVEL_STRONGBOX`, and the other's `SECURITY_LEVEL_TRUSTED_ENVIRONMENT` (check `KeyInfo` in a debugger)

## Results so far

Only these checks were run; the rest are still open.

| Phone | Signs and verifies | New face or fingerprint gives `ERR_KEY_INVALIDATED` | Passcode option | Cancel gives `ERR_CANCELLED` | Lockout gives `ERR_LOCKOUT` |
| --- | --- | --- | --- | --- | --- |
| Tecno Camon 12, Android 9 | Pass | Pass | Not supported before Android 11 | | |
| Samsung Galaxy S10, Android 12 | Pass | Pass | Pass, with fingerprint and with PIN or password | Pass | Pass |
| iPhone 12 Pro Max (Face ID), iOS 26.0 | Pass | Pass | Pass | Pass | |
| iPhone with Touch ID | | | | | |
