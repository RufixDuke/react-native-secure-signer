# react-native-secure-signer

[![A fingerprint whose ridges straighten into rows of dashes and dots, above the words: Biometric approvals your server can verify](https://raw.githubusercontent.com/RufixDuke/react-native-secure-signer/main/.github/banner.png)](https://secure-signer.rufixduke.ng)

Sign data with a key that lives in the phone's secure hardware, after a Face ID or fingerprint check. Your server verifies the signature with its standard crypto library.

**[Website and live demo](https://secure-signer.rufixduke.ng)**. If the package is useful to you, [star it on GitHub](https://github.com/RufixDuke/react-native-secure-signer) so other React Native developers can find it.

- The P-256 private key is made in the Secure Enclave (iOS) or Android Keystore and never leaves it.
- Every signature needs its own biometric check.
- Changing the enrolled faces or fingerprints invalidates the key.
- Both platforms return the same formats, so a server needs one verification path.

The package only makes keys and signs. Registering devices, issuing challenges, verifying signatures and showing a fallback are your app's and server's job.

## Install

Needs Expo SDK 55 or later, or bare React Native with [Expo modules installed](https://docs.expo.dev/bare/installing-expo-modules/). iOS 15.1+, Android 7.0+ (API 24), or your Expo SDK's minimum if that's higher. It doesn't work in Expo Go or on the web.

```sh
npx expo install react-native-secure-signer
```

Add the config plugin to `app.json`, then make a new native build:

```json
{
  "expo": {
    "plugins": [
      [
        "react-native-secure-signer",
        { "faceIDPermission": "Allow $(PRODUCT_NAME) to approve payments with Face ID." }
      ]
    ]
  }
}
```

| Plugin option | Default | |
| --- | --- | --- |
| `faceIDPermission` | The app's existing text, or "Allow $(PRODUCT_NAME) to use Face ID." | `NSFaceIDUsageDescription`, shown when iOS first asks to use Face ID |
| `keyPrefix` | `expo.modules.securesigner.` | Put before every alias in storage. Changing it later hides keys made with the old one |

**Without prebuild**, add `NSFaceIDUsageDescription` to `Info.plist` yourself. iOS kills the app at the first Face ID prompt if it's missing. `USE_BIOMETRIC` is merged from the package's own Android manifest.

## Use

```ts
import * as SecureSigner from 'react-native-secure-signer';

const alias = `payments.${userId}`;

// Setup
if (SecureSigner.isAvailable()) {
  const publicKey = await SecureSigner.createKey(alias);
  await api.registerDevice({ publicKey });
}

// Each approval
try {
  const challenge = await api.getChallenge({ amount, recipient });
  const signature = await SecureSigner.sign(alias, challenge, {
    promptTitle: `Send ${amount} to ${recipient}`,
  });
  await api.approve({ challenge, signature });
} catch (error) {
  if (error instanceof SecureSigner.SecureSignerError && error.code === 'ERR_KEY_INVALIDATED') {
    SecureSigner.deleteKey(alias);
    // Tell your server, and offer setup again.
  }
  // Show your own fallback, such as a PIN.
}
```

## API

| Function | Returns | |
| --- | --- | --- |
| `isSupported()` | `boolean` | Whether this build includes the native module |
| `isAvailable(options?)` | `boolean` | Whether the phone has secure hardware and an enrolled face or fingerprint |
| `createKey(alias, options?)` | `Promise<string>` | Creates a key, replacing any under that alias. Resolves with the public key |
| `hasKey(alias)` | `boolean` | Whether a key exists. A key invalidated by an enrolment change can still exist until `sign` finds out |
| `deleteKey(alias)` | `void` | Deletes the key. Does nothing if there isn't one |
| `sign(alias, payload, options)` | `Promise<string>` | Shows the prompt, then signs. Resolves with the signature |

Only `sign` shows a prompt, and only one `sign` can run at a time.

**Aliases** are 1 to 64 letters, digits, `.`, `_` or `-`. Put the user ID in the alias if several accounts can use one phone.

**`payload`** is a string, signed as its UTF-8 bytes, or `{ base64: '…' }` to sign raw bytes. The base64 must be standard and padded.

**`sign` options**

| Option | |
| --- | --- |
| `promptTitle` | Required. Say what the user is approving |
| `promptSubtitle` | Optional second line, Android only |
| `cancelLabel` | Default "Cancel" |

**`isAvailable` and `createKey` options**

`allowDevicePasscode` (default `false`) lets the phone's passcode approve a signature when biometrics fail or aren't set up. Pass the same value to both functions. It makes the key weaker:

- Anyone who knows the passcode can sign.
- Changing the enrolled biometrics no longer invalidates the key.
- Android 11+ only. On older versions the key stays biometric-only.
- On Android the system prompt shows its own passcode button in place of `cancelLabel`.

### Errors

Everything thrown or rejected is a `SecureSignerError` with a `code`:

| Code | When | What to do |
| --- | --- | --- |
| `ERR_CANCELLED` | The user closed the prompt, or the app went to the background | Show your fallback, keep biometrics on |
| `ERR_KEY_INVALIDATED` | No key under the alias, or it can never sign again | Delete the key, tell your server, offer setup again |
| `ERR_LOCKOUT` | Too many failed scans; the system has locked biometrics | Fall back, try again later |
| `ERR_UNAVAILABLE` | No secure hardware or biometrics, or any other failure | Fall back |
| `ERR_INVALID_ALIAS` | The alias breaks the rules above | Fix the call |

`hasKey` and `deleteKey` throw `ERR_INVALID_ALIAS` directly, since they aren't async.

## Verify on your server

| Output | Format |
| --- | --- |
| Public key | base64 DER SubjectPublicKeyInfo (SPKI), P-256 |
| Signature | base64 DER ECDSA with SHA-256 |

**Node.js**

```js
import { createPublicKey, verify } from 'node:crypto';

const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
const ok = verify('sha256', Buffer.from(payload, 'utf8'), key, Buffer.from(signature, 'base64'));
```

**Python (`cryptography`)**

```python
from base64 import b64decode
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

key = serialization.load_der_public_key(b64decode(public_key))
try:
    key.verify(b64decode(signature), payload.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
    ok = True
except InvalidSignature:
    ok = False
```

Signatures aren't normalised to low S. If your library insists on that (some blockchain ones do), turn it off or normalise first.

**What to sign.** Use a challenge your server issues: random, at least 16 bytes, used once, and expiring within a few minutes. To tie an approval to one action, put its details (amount, recipient) in the signed payload and check them on the server. Store one public key per device, and delete it when the user turns the feature off.

## Security model

| | iOS | Android |
| --- | --- | --- |
| Where the key lives | Secure Enclave | StrongBox if the phone has it, else the TEE. A software key is deleted and refused |
| A check for every signature | `.biometryCurrentSet`, new `LAContext` each time | `AUTH_BIOMETRIC_STRONG` with no time window, through a `CryptoObject` |
| Enrolment change | Invalidates the key | Invalidates the key |
| Backups | This device only, needs a passcode set | Never leaves the device |

A valid signature proves that the registered key signed the payload after a check on that phone. It doesn't prove:

- **That the key is in secure hardware.** The package has no key attestation yet, so register public keys only over a session you already trust.
- **What the user saw.** A compromised app could show one prompt and sign something else.

The package never logs keys, payloads or signatures.

## Edge cases

| Case | What happens | Suggested response |
| --- | --- | --- |
| A face or fingerprint is added or removed | `sign` rejects `ERR_KEY_INVALIDATED`. On Android, only adding one, or removing the last, is sure to do this | Delete the key, tell the server, offer setup again |
| App reinstalled | Android: the key is gone. iOS: it can survive, but your app's records don't | Treat "no record" as "not set up" and call `createKey`, which replaces any old key |
| All biometrics removed | `isAvailable()` is false, `sign` rejects `ERR_KEY_INVALIDATED` | Turn the feature off |
| Biometric lockout | `sign` rejects `ERR_LOCKOUT`; `isAvailable()` stays true | Fall back for this action |
| App backgrounded during the prompt | `sign` rejects `ERR_CANCELLED` | Same as a cancel |
| Two accounts on one phone | One key per alias | Put the user ID in the alias |
| Face ID permission refused | iOS: `isAvailable()` is false, `sign` rejects `ERR_UNAVAILABLE` | Point the user to Settings |
| Build without the module | `isSupported()`, `isAvailable()` and `hasKey()` are false, `deleteKey()` does nothing, the rest reject `ERR_UNAVAILABLE` | Hide the feature |
| iOS simulator | `isAvailable()` is false and `createKey` rejects | Test on a real phone |
| Android emulator | `isAvailable()` can be true with a test fingerprint, but `createKey` rejects if the emulator only has software keys. An Android 13 emulator also didn't invalidate keys, which real phones do | Test on a real phone |

## Tested phones

Signing, and key invalidation after a new face or fingerprint is added, have been checked on:

- iPhone 12 Pro Max, iOS 26.0 (Face ID)
- Samsung Galaxy S10, Android 12
- Tecno Camon 12, Android 9

Touch ID uses the same code as Face ID but hasn't been checked on a phone yet. The [device checklist](docs/device-checklist.md#results-so-far) has the details, and results from other phones are welcome.

## Development

```sh
npm install                 # also builds build/ and plugin/build/
npm run lint && npm run typecheck && npm test
cd example && npm install
npx expo run:ios --device   # or run:android --device
```

Before each release, run the [device checklist](docs/device-checklist.md) on real phones.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems [privately](https://github.com/RufixDuke/react-native-secure-signer/security/advisories/new).

## License

MIT
