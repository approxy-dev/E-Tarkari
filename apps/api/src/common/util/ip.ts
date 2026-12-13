import type { Request } from 'express';

/**
 * Client IP for rate limiting and abuse logging.
 *
 * The subtlety is that **this function never reads `X-Forwarded-For`**. Express
 * only populates `req.ip` from that header when `app.set('trust proxy', …)` has
 * been configured, and then it walks the chain from the right by the configured
 * number of hops. Reading the header directly would trust whatever the client
 * sent, so any caller could rotate a fake IP per request and never hit a limit.
 *
 * `TRUST_PROXY_HOPS` (default 0) is the single switch, applied once in
 * `main.ts`. With 0, `req.ip` is the socket address, which is what a direct
 * deployment wants; behind nginx or a load balancer the operator sets it to the
 * real number of proxies.
 */
export function clientIp(request: Request): string {
  const ip: string = request.ip ?? request.socket?.remoteAddress ?? '';
  return normalizeIp(ip);
}

/**
 * Normalises the two equivalent forms of the same address.
 *
 * Node reports an IPv4 connection over a dual-stack socket as
 * `::ffff:127.0.0.1`. Left as-is, one client reaches the limiter under two keys
 * (`::ffff:1.2.3.4` and `1.2.3.4`) and gets twice the allowance. The mapped
 * prefix is therefore stripped so a given client is always one key.
 */
export function normalizeIp(ip: string): string {
  if (!ip) return 'unknown';

  // `::ffff:1.2.3.4` -> `1.2.3.4`. Case-insensitive: the prefix is hex.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];

  // A zone id (`fe80::1%eth0`) is a local interface detail, not part of the
  // address identity, and would split one client across interfaces.
  const zone = ip.indexOf('%');
  if (zone !== -1) return ip.slice(0, zone);

  return ip;
}

/**
 * A rate-limit key suffix that cannot collide with another caller.
 *
 * Colons are the separator in the cache-key conventions (`rl:ip:…`), so an
 * address containing one would make two different keys look identical to
 * anything that splits on `:`. A v6 address contains colons by definition, so
 * they are replaced.
 */
export function ipForKey(ip: string): string {
  return normalizeIp(ip).replace(/:/g, '_');
}
