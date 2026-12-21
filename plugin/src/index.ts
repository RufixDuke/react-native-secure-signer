import {
  AndroidConfig,
  type ConfigPlugin,
  createRunOncePlugin,
  withAndroidManifest,
  withInfoPlist,
} from 'expo/config-plugins';

const pkg: { name: string; version: string } = require('../../package.json');

const DEFAULT_FACE_ID_PERMISSION = 'Allow $(PRODUCT_NAME) to use Face ID.';
const IOS_KEY_PREFIX = 'SecureSignerKeyPrefix';
const ANDROID_KEY_PREFIX = 'expo.modules.securesigner.KEY_PREFIX';
const USE_BIOMETRIC = 'android.permission.USE_BIOMETRIC';

export type SecureSignerPluginProps = {
  /** The text iOS shows when it first asks to use Face ID (`NSFaceIDUsageDescription`). */
  faceIDPermission?: string;
  /**
   * Put before every alias when a key is stored. Changing it later hides the keys that were
   * made with the old one.
   */
  keyPrefix?: string;
};

const withSecureSigner: ConfigPlugin<SecureSignerPluginProps | void> = (config, props) => {
  const { faceIDPermission, keyPrefix } = props ?? {};
  // Starts with a letter, so Android doesn't read the manifest value as a number.
  if (keyPrefix !== undefined && !/^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(keyPrefix)) {
    throw new Error(
      `${pkg.name}: keyPrefix must be 1 to 128 letters, digits, ".", "_" or "-", starting with a letter`
    );
  }

  config = withInfoPlist(config, (config) => {
    const plist = config.modResults;
    // Without this text, iOS kills the app at its first Face ID prompt.
    plist.NSFaceIDUsageDescription =
      faceIDPermission || plist.NSFaceIDUsageDescription || DEFAULT_FACE_ID_PERMISSION;
    if (keyPrefix) {
      plist[IOS_KEY_PREFIX] = keyPrefix;
    } else {
      delete plist[IOS_KEY_PREFIX];
    }
    return config;
  });

  config = AndroidConfig.Permissions.withPermissions(config, [USE_BIOMETRIC]);

  return withAndroidManifest(config, (config) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
    if (keyPrefix) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, ANDROID_KEY_PREFIX, keyPrefix);
    } else {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(app, ANDROID_KEY_PREFIX);
    }
    return config;
  });
};

export default createRunOncePlugin(withSecureSigner, pkg.name, pkg.version);
