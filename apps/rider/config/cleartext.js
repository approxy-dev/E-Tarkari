// Cleartext (plain HTTP) policy for Android builds.
//
// A release APK blocks http:// by default. That is correct for
// production (HTTPS API) but breaks the local-testing shape where the
// API runs on the developer's PC and the phone reaches it over the LAN
// at http://<PC-LAN-IP>:4000.
//
// Cleartext is therefore opt-in with TWO conditions, both required:
//   1. EXPO_PUBLIC_ALLOW_CLEARTEXT=1 (set only by the eas.json
//      `preview-lan` profile), and
//   2. EXPO_PUBLIC_API_URL is http:// to a private-LAN / localhost host.
// A production https:// build can never enable cleartext, even if the
// flag leaks into its environment, and a public http:// host never
// qualifies either.

function isPrivateLanHost(hostname) {
  if (!hostname) return false;
  const host = String(hostname)
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) {
    return true;
  }
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) {
    return false;
  }
  const [a, b] = parts.map(Number);
  if (a === 127 || a === 10) return true; // loopback, private 10/8
  if (a === 192 && b === 168) return true; // private 192.168/16
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16/12
  return false;
}

function shouldAllowCleartext({ apiUrl, allowFlag } = {}) {
  if (allowFlag !== '1' && allowFlag !== 'true') return false;
  if (!apiUrl) return false;
  let url;
  try {
    url = new URL(apiUrl);
  } catch {
    return false;
  }
  return url.protocol === 'http:' && isPrivateLanHost(url.hostname);
}

module.exports = { isPrivateLanHost, shouldAllowCleartext };
