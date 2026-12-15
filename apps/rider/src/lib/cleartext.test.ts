import { describe, expect, it } from 'vitest';

import { isPrivateLanHost, shouldAllowCleartext } from '../../config/cleartext.js';

describe('isPrivateLanHost', () => {
  it('accepts localhost, mDNS and private IPv4 ranges', () => {
    for (const host of [
      'localhost',
      'my-pc.local',
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.10',
      '172.16.0.2',
      '172.31.255.1',
      '::1',
    ]) {
      expect(isPrivateLanHost(host), host).toBe(true);
    }
  });

  it('rejects public hosts and non-private 172 addresses', () => {
    for (const host of [
      'api.etarkari.example',
      '8.8.8.8',
      '172.15.0.1',
      '172.32.0.1',
      '192.169.1.1',
      '',
    ]) {
      expect(isPrivateLanHost(host), host).toBe(false);
    }
  });
});

describe('shouldAllowCleartext', () => {
  it('allows LAN http only with the explicit opt-in flag', () => {
    expect(
      shouldAllowCleartext({
        apiUrl: 'http://192.168.1.10:4000',
        allowFlag: '1',
      }),
    ).toBe(true);
    expect(shouldAllowCleartext({ apiUrl: 'http://192.168.1.10:4000' })).toBe(false);
    expect(
      shouldAllowCleartext({
        apiUrl: 'http://192.168.1.10:4000',
        allowFlag: '0',
      }),
    ).toBe(false);
  });

  it('never allows cleartext for production https, even with the flag', () => {
    expect(
      shouldAllowCleartext({
        apiUrl: 'https://api.etarkari.example',
        allowFlag: '1',
      }),
    ).toBe(false);
    expect(
      shouldAllowCleartext({
        apiUrl: 'https://192.168.1.10:4000',
        allowFlag: '1',
      }),
    ).toBe(false);
  });

  it('never allows cleartext to a public http host', () => {
    expect(
      shouldAllowCleartext({
        apiUrl: 'http://api.etarkari.example',
        allowFlag: '1',
      }),
    ).toBe(false);
  });

  it('fails closed on missing or malformed URLs', () => {
    expect(shouldAllowCleartext({ allowFlag: '1' })).toBe(false);
    expect(shouldAllowCleartext({ apiUrl: 'not a url', allowFlag: '1' })).toBe(false);
    expect(shouldAllowCleartext()).toBe(false);
  });
});
