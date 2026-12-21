import { requireOptionalNativeModule } from 'expo';

/**
 * - `ERR_CANCELLED`: the user closed the prompt, or the app went to the background.
 * - `ERR_KEY_INVALIDATED`: there's no key under the alias, or it can never sign again.
 * - `ERR_LOCKOUT`: too many failed scans; the system has locked biometrics for now.
 * - `ERR_UNAVAILABLE`: no secure hardware or biometrics, or any other failure.
 * - `ERR_INVALID_ALIAS`: the alias isn't 1 to 64 letters, digits, `.`, `_` or `-`.
 */
export type SecureSignerErrorCode =
  | 'ERR_CANCELLED'
  | 'ERR_KEY_INVALIDATED'
  | 'ERR_LOCKOUT'
  | 'ERR_UNAVAILABLE'
  | 'ERR_INVALID_ALIAS';

export type KeyOptions = {
  /**
   * Let the device passcode approve a signature when biometrics fail or aren't set up. This is
   * weaker: anyone who knows the passcode can sign, and changing the enrolled biometrics no
   * longer invalidates the key. On Android it needs Android 11; older versions stay
   * biometric-only.
   * @default false
   */
  allowDevicePasscode?: boolean;
};

export type SignOptions = {
  /** Shown in the system prompt. Say what the user is approving. */
  promptTitle: string;
  /** A second line in the prompt. Android only. */
  promptSubtitle?: string;
  /**
   * The prompt's cancel button. Android doesn't show it for a key made with
   * `allowDevicePasscode`.
   * @default 'Cancel'
   */
  cancelLabel?: string;
};

/** A string is signed as its UTF-8 bytes. Use `{ base64 }` to sign raw bytes. */
export type SignPayload = string | { base64: string };

interface NativeSecureSigner {
  isAvailable(allowPasscode: boolean): boolean;
  hasKey(alias: string): boolean;
  deleteKey(alias: string): void;
  createKey(alias: string, allowPasscode: boolean): Promise<string>;
  sign(
    alias: string,
    payload: string,
    isBase64: boolean,
    options: { promptTitle: string; promptSubtitle?: string; cancelLabel: string }
  ): Promise<string>;
}

/** Every error this package throws or rejects with. */
export class SecureSignerError extends Error {
  readonly code: SecureSignerErrorCode;

  constructor(code: SecureSignerErrorCode, message: string) {
    super(message);
    this.name = 'SecureSignerError';
    this.code = code;
  }
}

// Optional, so a JavaScript update that reaches a build without the native module still runs.
const native = requireOptionalNativeModule<NativeSecureSigner>('SecureSigner');

const ALIAS = /^[A-Za-z0-9._-]{1,64}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const NATIVE_CODES: readonly unknown[] = [
  'ERR_CANCELLED',
  'ERR_KEY_INVALIDATED',
  'ERR_LOCKOUT',
  'ERR_UNAVAILABLE',
] satisfies SecureSignerErrorCode[];

let signing = false;

function checkAlias(alias: string): void {
  if (typeof alias !== 'string' || !ALIAS.test(alias)) {
    throw new SecureSignerError(
      'ERR_INVALID_ALIAS',
      'An alias must be 1 to 64 characters: letters, digits, ".", "_" and "-"'
    );
  }
}

function requireNative(): NativeSecureSigner {
  if (!native) {
    throw new SecureSignerError(
      'ERR_UNAVAILABLE',
      "This build doesn't include the SecureSigner native module"
    );
  }
  return native;
}

/** Turns a native error into one with a documented code. */
function toSecureSignerError(error: unknown): SecureSignerError {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return new SecureSignerError(
    NATIVE_CODES.includes(code) ? (code as SecureSignerErrorCode) : 'ERR_UNAVAILABLE',
    typeof message === 'string' ? message : 'Unknown error'
  );
}

/** Whether this build includes the native module. False in Expo Go. */
export function isSupported(): boolean {
  return native != null;
}

/**
 * Whether the phone has secure hardware and at least one enrolled face or fingerprint. With
 * `allowDevicePasscode`, a device passcode is enough.
 */
export function isAvailable(options: KeyOptions = {}): boolean {
  try {
    return !!native?.isAvailable(options.allowDevicePasscode === true);
  } catch {
    return false;
  }
}

/**
 * Creates a key, replacing any key under the same alias. Shows no prompt.
 * @returns The public key as base64 DER SubjectPublicKeyInfo.
 */
export async function createKey(alias: string, options: KeyOptions = {}): Promise<string> {
  checkAlias(alias);
  const module = requireNative();
  try {
    return await module.createKey(alias, options.allowDevicePasscode === true);
  } catch (error) {
    throw toSecureSignerError(error);
  }
}

/**
 * Whether a key exists under the alias. Shows no prompt. A key that an enrollment change has
 * invalidated can still exist until `sign` finds out.
 * @throws `ERR_INVALID_ALIAS`
 */
export function hasKey(alias: string): boolean {
  checkAlias(alias);
  try {
    return !!native?.hasKey(alias);
  } catch {
    return false;
  }
}

/**
 * Deletes the key under the alias. Does nothing if there isn't one.
 * @throws `ERR_INVALID_ALIAS`, or `ERR_UNAVAILABLE` if the system couldn't delete the key.
 */
export function deleteKey(alias: string): void {
  checkAlias(alias);
  try {
    native?.deleteKey(alias);
  } catch (error) {
    throw toSecureSignerError(error);
  }
}

/**
 * Shows the biometric prompt, then signs `payload` with ECDSA P-256 and SHA-256. Only one call
 * can run at a time; a second one rejects with `ERR_UNAVAILABLE`.
 * @returns The signature as base64 DER.
 */
export async function sign(
  alias: string,
  payload: SignPayload,
  options: SignOptions
): Promise<string> {
  checkAlias(alias);
  const module = requireNative();

  if (typeof options?.promptTitle !== 'string' || !options.promptTitle.trim()) {
    throw new SecureSignerError('ERR_UNAVAILABLE', 'promptTitle is required');
  }
  const isBase64 = typeof payload !== 'string';
  const data = isBase64 ? payload?.base64 : payload;
  if (typeof data !== 'string' || (isBase64 && !BASE64.test(data))) {
    throw new SecureSignerError(
      'ERR_UNAVAILABLE',
      'The payload must be a string or { base64 } with padded standard base64'
    );
  }
  if (signing) {
    throw new SecureSignerError('ERR_UNAVAILABLE', 'Another signature is waiting for approval');
  }

  signing = true;
  try {
    return await module.sign(alias, data, isBase64, {
      promptTitle: options.promptTitle,
      promptSubtitle: options.promptSubtitle,
      cancelLabel: options.cancelLabel?.trim() ? options.cancelLabel : 'Cancel',
    });
  } catch (error) {
    throw toSecureSignerError(error);
  } finally {
    signing = false;
  }
}
