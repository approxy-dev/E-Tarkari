import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientIp, ipForKey, normalizeIp } from './ip.js';

/**
 * IP extraction decides what a rate limit counts. If one client can present two
 * keys, every per-IP limit is worth double; if two clients share a key, one
 * user's flood locks out another.
 */

function request(ip: string | undefined, remoteAddress?: string): Request {
  return { ip, socket: { remoteAddress } } as unknown as Request;
}

describe('normalizeIp', () => {
  it('strips the IPv4-mapped IPv6 prefix', () => {
    // Node reports an IPv4 connection on a dual-stack socket this way, and the
    // two forms are the same client — one key, not two.
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(normalizeIp('::FFFF:203.0.113.7')).toBe('203.0.113.7');
  });

  it('leaves a plain IPv4 address alone', () => {
    expect(normalizeIp('203.0.113.7')).toBe('203.0.113.7');
  });

  it('leaves a real IPv6 address alone', () => {
    expect(normalizeIp('2001:db8::1')).toBe('2001:db8::1');
  });

  it('strips a zone id', () => {
    // `fe80::1%eth0` and `fe80::1%wlan0` are one host; the interface is not
    // part of its identity.
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
  });

  it('returns a placeholder for an empty value', () => {
    expect(normalizeIp('')).toBe('unknown');
  });
});

describe('clientIp', () => {
  it('uses req.ip, which Express already resolved through trust proxy', () => {
    expect(clientIp(request('198.51.100.4'))).toBe('198.51.100.4');
  });

  it('falls back to the socket address', () => {
    expect(clientIp(request(undefined, '198.51.100.5'))).toBe('198.51.100.5');
  });

  it('never reads X-Forwarded-For itself', () => {
    // Trusting that header directly would let any caller rotate a fake IP and
    // never hit a limit. Express populates req.ip from it only when the operator
    // configured trust proxy, and this function defers to that decision.
    const spoofed = {
      ip: '198.51.100.9',
      socket: { remoteAddress: '198.51.100.9' },
      headers: { 'x-forwarded-for': '1.2.3.4' },
    } as unknown as Request;
    expect(clientIp(spoofed)).toBe('198.51.100.9');
    expect(clientIp(spoofed)).not.toBe('1.2.3.4');
  });

  it('returns a placeholder when neither is available', () => {
    expect(clientIp(request(undefined))).toBe('unknown');
  });

  it('normalizes the mapped form', () => {
    expect(clientIp(request('::ffff:10.0.0.1'))).toBe('10.0.0.1');
  });
});

describe('ipForKey', () => {
  it('replaces colons, which would break the cache-key convention', () => {
    // Cache keys are colon-separated (`rl:ip:{ip}`). A v6 address contains
    // colons, so a key that kept them could be ambiguous to anything that
    // splits on the separator.
    expect(ipForKey('2001:db8::1')).toBe('2001_db8__1');
  });

  it('leaves an IPv4 address unchanged', () => {
    expect(ipForKey('203.0.113.7')).toBe('203.0.113.7');
  });

  it('does not produce a key that collides with a different address', () => {
    expect(ipForKey('2001:db8::1')).not.toBe(ipForKey('2001:db8:0:1'));
  });
});
