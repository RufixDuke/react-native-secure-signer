import type { ExpoConfig } from 'expo/config';

import withSecureSigner, { type SecureSignerPluginProps } from '../index';

type Mods = {
  ios: { infoPlist: (config: any) => Promise<any> };
  android: { manifest: (config: any) => Promise<any> };
};

async function run(props?: SecureSignerPluginProps, infoPlist: Record<string, string> = {}) {
  const base: ExpoConfig = { name: 'app', slug: 'app' };
  const config = withSecureSigner(base, props) as ExpoConfig & { mods: Mods };
  const manifest = { manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } };
  const run = async (mod: (config: any) => Promise<any>, modResults: unknown) =>
    (await mod({ ...config, modResults, modRequest: { nextMod: (c: unknown) => c } })).modResults;
  return {
    config,
    plist: await run(config.mods.ios.infoPlist, infoPlist),
    metaData: (await run(config.mods.android.manifest, manifest)).manifest.application[0][
      'meta-data'
    ],
  };
}

it('adds default Face ID text and the Android permission', async () => {
  const { config, plist, metaData } = await run();
  expect(plist).toEqual({ NSFaceIDUsageDescription: 'Allow $(PRODUCT_NAME) to use Face ID.' });
  expect(config.android?.permissions).toContain('android.permission.USE_BIOMETRIC');
  expect(metaData ?? []).toEqual([]);
});

it('keeps Face ID text the app already has, unless given its own', async () => {
  const existing = { NSFaceIDUsageDescription: 'Existing' };
  expect((await run({}, { ...existing })).plist).toEqual(existing);
  expect((await run({ faceIDPermission: 'Mine' }, { ...existing })).plist).toEqual({
    NSFaceIDUsageDescription: 'Mine',
  });
});

it('writes the key prefix to both platforms', async () => {
  const { plist, metaData } = await run({ keyPrefix: 'com.example.keys.' });
  expect(plist.SecureSignerKeyPrefix).toBe('com.example.keys.');
  expect(metaData).toEqual([
    {
      $: {
        'android:name': 'expo.modules.securesigner.KEY_PREFIX',
        'android:value': 'com.example.keys.',
      },
    },
  ]);
});

it.each(['', '123', 'has space', '.dot'])('refuses the key prefix %j', async (keyPrefix) => {
  await expect(run({ keyPrefix })).rejects.toThrow('keyPrefix');
});
