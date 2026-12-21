import type * as SecureSigner from '../index';

const native = {
  isAvailable: jest.fn(),
  hasKey: jest.fn(),
  deleteKey: jest.fn(),
  createKey: jest.fn(),
  sign: jest.fn(),
};
let mockNative: typeof native | null;

jest.mock('expo', () => ({ requireOptionalNativeModule: () => mockNative }));

function load(withNative = true): typeof SecureSigner {
  mockNative = withNative ? native : null;
  let module!: typeof SecureSigner;
  jest.isolateModules(() => {
    module = require('../index');
  });
  return module;
}

const prompt = { promptTitle: 'Approve transfer' };
const nativeError = (code: string) => Object.assign(new Error('native message'), { code });

beforeEach(() => jest.resetAllMocks());

describe('aliases', () => {
  const invalid = ['', 'a'.repeat(65), 'has space', 'a/b', 'é', 'a\n', undefined, null, 7];

  it.each(invalid)('refuses %j everywhere, before reaching native code', async (value) => {
    const signer = load();
    const alias = value as string;
    const expected = { code: 'ERR_INVALID_ALIAS' };

    await expect(signer.createKey(alias)).rejects.toMatchObject(expected);
    await expect(signer.sign(alias, 'x', prompt)).rejects.toMatchObject(expected);
    expect(() => signer.hasKey(alias)).toThrow(expect.objectContaining(expected));
    expect(() => signer.deleteKey(alias)).toThrow(expect.objectContaining(expected));
    for (const fn of Object.values(native)) expect(fn).not.toHaveBeenCalled();
  });

  it.each(['a', 'a'.repeat(64), 'payments.user_1-A'])('accepts %s', (alias) => {
    native.hasKey.mockReturnValue(true);
    expect(load().hasKey(alias)).toBe(true);
    expect(native.hasKey).toHaveBeenCalledWith(alias);
  });
});

describe('without the native module', () => {
  it('reports it and never crashes', async () => {
    const signer = load(false);
    expect(signer.isSupported()).toBe(false);
    expect(signer.isAvailable()).toBe(false);
    expect(signer.hasKey('a')).toBe(false);
    expect(() => signer.deleteKey('a')).not.toThrow();
    await expect(signer.createKey('a')).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    await expect(signer.sign('a', 'x', prompt)).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
  });
});

describe('errors', () => {
  it.each(['ERR_CANCELLED', 'ERR_KEY_INVALIDATED', 'ERR_LOCKOUT', 'ERR_UNAVAILABLE'])(
    'keeps %s',
    async (code) => {
      const signer = load();
      native.sign.mockRejectedValue(nativeError(code));
      native.createKey.mockRejectedValue(nativeError(code));
      const error = await signer.sign('a', 'x', prompt).catch((e) => e);
      expect(error).toBeInstanceOf(signer.SecureSignerError);
      expect(error).toMatchObject({ code, message: 'native message' });
      await expect(signer.createKey('a')).rejects.toMatchObject({ code });
    }
  );

  it.each([nativeError('ERR_UNEXPECTED'), new Error('no code'), undefined, 'text'])(
    'turns anything else into ERR_UNAVAILABLE',
    async (error) => {
      native.sign.mockRejectedValue(error);
      await expect(load().sign('a', 'x', prompt)).rejects.toMatchObject({
        code: 'ERR_UNAVAILABLE',
      });
    }
  );

  it('answers false when a native check throws', () => {
    const signer = load();
    const fail = () => {
      throw new Error('keystore');
    };
    native.isAvailable.mockImplementation(fail);
    native.hasKey.mockImplementation(fail);
    expect(signer.isAvailable()).toBe(false);
    expect(signer.hasKey('a')).toBe(false);
  });

  it('reports a failed delete', () => {
    native.deleteKey.mockImplementation(() => {
      throw nativeError('ERR_UNAVAILABLE');
    });
    expect(() => load().deleteKey('a')).toThrow(
      expect.objectContaining({ code: 'ERR_UNAVAILABLE' })
    );
  });
});

describe('device passcode', () => {
  it('is off unless asked for', async () => {
    const signer = load();
    signer.isAvailable();
    await signer.createKey('a');
    expect(native.isAvailable).toHaveBeenCalledWith(false);
    expect(native.createKey).toHaveBeenCalledWith('a', false);
  });

  it('is passed on when asked for', async () => {
    const signer = load();
    signer.isAvailable({ allowDevicePasscode: true });
    await signer.createKey('a', { allowDevicePasscode: true });
    expect(native.isAvailable).toHaveBeenCalledWith(true);
    expect(native.createKey).toHaveBeenCalledWith('a', true);
  });
});

describe('sign', () => {
  it('signs text, with a default cancel label', async () => {
    native.sign.mockResolvedValue('signature');
    await expect(load().sign('a', 'héllo', prompt)).resolves.toBe('signature');
    expect(native.sign).toHaveBeenCalledWith('a', 'héllo', false, {
      promptTitle: 'Approve transfer',
      cancelLabel: 'Cancel',
    });
  });

  it('signs raw bytes and passes every option', async () => {
    const options = { promptTitle: 'T', promptSubtitle: 'S', cancelLabel: 'No' };
    await load().sign('a', { base64: 'AP8=' }, options);
    expect(native.sign).toHaveBeenCalledWith('a', 'AP8=', true, options);
  });

  it.each([{ base64: 'AP8' }, { base64: 'a-_=' }, { base64: 'AP8=\n' }, {}, null, 5])(
    'refuses the payload %j',
    async (payload) => {
      await expect(load().sign('a', payload as string, prompt)).rejects.toMatchObject({
        code: 'ERR_UNAVAILABLE',
      });
      expect(native.sign).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, {}, { promptTitle: '' }, { promptTitle: ' ' }])(
    'needs a prompt title, not %j',
    async (options) => {
      await expect(load().sign('a', 'x', options as typeof prompt)).rejects.toMatchObject({
        code: 'ERR_UNAVAILABLE',
      });
      expect(native.sign).not.toHaveBeenCalled();
    }
  );

  it('runs one at a time, and again after a failure', async () => {
    const signer = load();
    let cancel!: (error: Error) => void;
    native.sign.mockReturnValueOnce(new Promise((_, reject) => (cancel = reject)));
    const first = signer.sign('a', 'x', prompt);
    await expect(signer.sign('a', 'y', prompt)).rejects.toMatchObject({ code: 'ERR_UNAVAILABLE' });
    expect(native.sign).toHaveBeenCalledTimes(1);

    cancel(nativeError('ERR_CANCELLED'));
    await expect(first).rejects.toMatchObject({ code: 'ERR_CANCELLED' });
    native.sign.mockResolvedValueOnce('ok');
    await expect(signer.sign('a', 'z', prompt)).resolves.toBe('ok');
  });
});
