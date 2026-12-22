# Contributing

Thanks for helping. Bug reports, results from real phones and pull requests are all welcome.

## Pull requests

`main` is protected: every change goes through a pull request, and CI has to pass before it can be merged.

1. Fork the repo and create a branch.
2. Make your change, with tests for anything in `src/` or `plugin/`.
3. Run the checks below.
4. Open a pull request that says what changed and why.

For anything large, or a change to the API, open an issue first so we can agree on the approach.

## Setup

```sh
npm install                 # also builds build/ and plugin/build/
npm run lint && npm run typecheck && npm test
```

To run the example on a phone:

```sh
cd example && npm install
npx expo run:ios --device   # or run:android --device
```

## Changes to native code

Biometrics and secure hardware only behave properly on real phones. If you change `ios/` or `android/`, run the relevant parts of the [device checklist](docs/device-checklist.md) and say in the pull request which phones you used. If you don't have one, say so.

These settings are the point of the package, and a change that weakens any of them is a breaking change:

- The private key is made in secure hardware and never leaves it.
- Every signature needs its own check.
- Changing the enrolled biometrics invalidates the key, unless the app allowed the passcode.

Never log keys, payloads or signatures.

## Security problems

Don't open a public issue. See [SECURITY.md](SECURITY.md).
