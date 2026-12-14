/**
 * Semver-ish version comparison for the force-update gate (T10.01).
 *
 * `GET /app/config` publishes `minAppVersion` per platform as dotted
 * numbers ("1.2.0"); the app's own version comes from Expo config.
 * Comparison is numeric per segment — "1.10.0" is newer than "1.9.9",
 * which a string compare gets wrong. Missing segments count as 0
 * ("1.2" == "1.2.0"); a leading "v" and any "-prerelease"/"+build"
 * suffix are ignored for the numeric core. A segment that is not a
 * plain non-negative integer makes the whole version unparseable:
 * the gate treats an unparseable *minimum* as no gate (never lock
 * users out on a malformed server value) and an unparseable *app*
 * version as below any minimum (a build that cannot name itself
 * should update).
 */

export function parseVersion(version: string): number[] | null {
  const core = version.trim().replace(/^v/i, '').split(/[-+]/)[0] ?? '';
  if (core === '') return null;
  const parts = core.split('.');
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    numbers.push(Number(part));
  }
  return numbers;
}

/** -1 when a < b, 0 when equal, 1 when a > b; null when either is unparseable. */
export function compareVersions(a: string, b: string): number | null {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return null;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** True when `appVersion` is below the published minimum for its platform. */
export function isBelowMinimum(appVersion: string, minVersion: string): boolean {
  if (parseVersion(minVersion) === null) return false;
  if (parseVersion(appVersion) === null) return true;
  return (compareVersions(appVersion, minVersion) ?? 0) < 0;
}
