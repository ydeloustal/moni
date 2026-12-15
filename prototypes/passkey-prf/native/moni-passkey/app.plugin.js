/**
 * PROTOTYPE config plugin (docs/PROTOTYPE_PASSKEY_PRF.md): declares the passkey domain of a TEST build.
 * - Android: `asset_statements` meta-data pointing to https://<domain>/.well-known/assetlinks.json;
 * - iOS: associated domain `webcredentials:<domain>` (the AASA file is served by <domain>).
 * Usage in a throwaway app config: plugins: [['./modules/moni-passkey/app.plugin.js', { domain: 'prf-test.ydeloustal.fr' }]]
 */
const {
  AndroidConfig,
  withAndroidManifest,
  withEntitlementsPlist,
  withStringsXml,
} = require('expo/config-plugins');

module.exports = function withMoniPasskey(config, { domain, developerMode = false } = {}) {
  if (!domain) throw new Error('moni-passkey: the `domain` option is required');

  config = withStringsXml(config, mod => {
    // strings.xml keeps double quotes only when they are escaped.
    const value = `[{\\"include\\": \\"https://${domain}/.well-known/assetlinks.json\\"}]`;
    mod.modResults = AndroidConfig.Strings.setStringItem(
      [
        AndroidConfig.Resources.buildResourceItem({
          name: 'asset_statements',
          value,
          translatable: false,
        }),
      ],
      mod.modResults,
    );
    return mod;
  });

  config = withAndroidManifest(config, mod => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      application,
      'asset_statements',
      '@string/asset_statements',
      'resource',
    );
    return mod;
  });

  config = withEntitlementsPlist(config, mod => {
    const key = 'com.apple.developer.associated-domains';
    // ?mode=developer: the device reads the AASA file from the server, not Apple's CDN (development builds).
    const entry = `webcredentials:${domain}${developerMode ? '?mode=developer' : ''}`;
    mod.modResults[key] = [...new Set([...(mod.modResults[key] ?? []), entry])];
    return mod;
  });

  return config;
};
