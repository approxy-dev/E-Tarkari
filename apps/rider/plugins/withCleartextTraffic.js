// Local Expo config plugin: writes android:usesCleartextTraffic into
// the generated AndroidManifest. The value is decided in app.config.js
// via config/cleartext.js (opt-in, private-LAN http only); production
// builds get an explicit "false" so the manifest is unambiguous.
const { withAndroidManifest } = require('expo/config-plugins');

function withCleartextTraffic(config, { allowCleartextTraffic } = {}) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application) {
      application.$['android:usesCleartextTraffic'] = allowCleartextTraffic ? 'true' : 'false';
    }
    return cfg;
  });
}

module.exports = withCleartextTraffic;
