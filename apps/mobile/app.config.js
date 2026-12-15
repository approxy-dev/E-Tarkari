// Dynamic Expo config layered over app.json (which stays the static
// source for identity/plugins; `eas init` writes extra.eas.projectId
// there and it flows through here).
//
// Only job: decide Android cleartext for this build. It is ON only for
// local/LAN testing — EXPO_PUBLIC_ALLOW_CLEARTEXT=1 (eas.json
// `preview-lan` profile) AND an http:// private-LAN/localhost
// EXPO_PUBLIC_API_URL. Production https:// builds always get
// cleartext OFF. See config/cleartext.js and
// docs/runbooks/mobile-release.md (APK against a PC server).
const { shouldAllowCleartext } = require('./config/cleartext');

module.exports = ({ config }) => {
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  const allowCleartextTraffic = shouldAllowCleartext({
    apiUrl,
    allowFlag: process.env.EXPO_PUBLIC_ALLOW_CLEARTEXT,
  });

  return {
    ...config,
    android: {
      ...config.android,
      usesCleartextTraffic: allowCleartextTraffic,
    },
    plugins: [
      ...(config.plugins ?? []),
      ['./plugins/withCleartextTraffic.js', { allowCleartextTraffic }],
    ],
    extra: {
      ...config.extra,
      ...(apiUrl ? { apiUrl } : {}),
      allowCleartextTraffic,
    },
  };
};
