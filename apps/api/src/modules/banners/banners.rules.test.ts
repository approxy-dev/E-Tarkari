import { describe, expect, it } from 'vitest';
import {
  bannerState,
  isHttpsBannerUrl,
  linkTargetProblem,
  windowProblem,
} from './banners.rules.js';

/**
 * Banner rules (T7.03): the pure link/window/state judgements the
 * schema and service share. The security-relevant half is the URL
 * rule — a banner link is rendered on the home screen, so anything
 * that is not a plain https URL must be refused at write time.
 */

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('isHttpsBannerUrl', () => {
  it('accepts ordinary https URLs', () => {
    expect(isHttpsBannerUrl('https://example.com/sale?x=1#top')).toBe(true);
    expect(isHttpsBannerUrl('https://sub.example.co.np:8443/a/b')).toBe(true);
  });

  it('refuses non-https schemes, including script-bearing ones', () => {
    for (const value of [
      'http://example.com',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      '//example.com/sale',
      'example.com/sale',
    ]) {
      expect(isHttpsBannerUrl(value), value).toBe(false);
    }
  });

  it('refuses credentials, missing hosts, whitespace and overlong URLs', () => {
    expect(isHttpsBannerUrl('https://user:pass@example.com/')).toBe(false);
    // 'https:///path' parses as host 'path' — an ordinary https
    // URL to a (probably nonexistent) host, not a smuggling vector.
    expect(isHttpsBannerUrl('https://')).toBe(false);
    // The URL parser strips tabs/newlines; they are refused first so
    // a smuggled control character cannot change the parsed host.
    expect(isHttpsBannerUrl('https://exa\tmple.com/')).toBe(false);
    expect(isHttpsBannerUrl('https://example.com/a b')).toBe(false);
    expect(isHttpsBannerUrl(`https://example.com/${'a'.repeat(2048)}`)).toBe(false);
    expect(isHttpsBannerUrl('')).toBe(false);
  });
});

describe('linkTargetProblem', () => {
  it('none carries no target', () => {
    expect(linkTargetProblem('none', null)).toBeNull();
    expect(linkTargetProblem('none', UUID)).toEqual({
      field: 'linkTarget',
      rule: 'link_target_not_allowed',
    });
  });

  it('entity links require a UUID-shaped target', () => {
    for (const type of ['product', 'category', 'store', 'offer'] as const) {
      expect(linkTargetProblem(type, UUID), type).toBeNull();
      expect(linkTargetProblem(type, null), type).toEqual({
        field: 'linkTarget',
        rule: 'link_target_required',
      });
      expect(linkTargetProblem(type, 'not-a-uuid'), type).toEqual({
        field: 'linkTarget',
        rule: 'link_target_invalid',
      });
    }
  });

  it('url links require an https URL', () => {
    expect(linkTargetProblem('url', 'https://example.com')).toBeNull();
    expect(linkTargetProblem('url', null)).toEqual({
      field: 'linkTarget',
      rule: 'link_target_required',
    });
    expect(linkTargetProblem('url', 'http://example.com')).toEqual({
      field: 'linkTarget',
      rule: 'link_url_invalid',
    });
  });
});

describe('windowProblem', () => {
  const start = new Date('2026-12-20T00:00:00.000Z');
  const end = new Date('2026-12-27T00:00:00.000Z');

  it('open bounds are always coherent', () => {
    expect(windowProblem(null, null)).toBeNull();
    expect(windowProblem(start, null)).toBeNull();
    expect(windowProblem(null, end)).toBeNull();
  });

  it('a closed window must end after it starts (chk_banner_dates)', () => {
    expect(windowProblem(start, end)).toBeNull();
    expect(windowProblem(end, start)).toEqual({
      field: 'endsAt',
      rule: 'banner_window_invalid',
    });
    // Equal bounds are an empty window; the CHECK is strict.
    expect(windowProblem(start, start)).toEqual({
      field: 'endsAt',
      rule: 'banner_window_invalid',
    });
  });
});

describe('bannerState', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');
  const past = new Date('2026-12-19T00:00:00.000Z');
  const future = new Date('2026-12-21T00:00:00.000Z');

  it('inactive wins over the window', () => {
    expect(bannerState({ isActive: false, startsAt: null, endsAt: null }, now)).toBe('inactive');
    expect(bannerState({ isActive: false, startsAt: null, endsAt: past }, now)).toBe('inactive');
  });

  it('live inside (or without) the window', () => {
    expect(bannerState({ isActive: true, startsAt: null, endsAt: null }, now)).toBe('live');
    expect(bannerState({ isActive: true, startsAt: past, endsAt: future }, now)).toBe('live');
    // startsAt is inclusive: starting exactly now is live.
    expect(bannerState({ isActive: true, startsAt: now, endsAt: null }, now)).toBe('live');
  });

  it('scheduled before startsAt, expired at/after endsAt', () => {
    expect(bannerState({ isActive: true, startsAt: future, endsAt: null }, now)).toBe('scheduled');
    expect(bannerState({ isActive: true, startsAt: null, endsAt: past }, now)).toBe('expired');
    // endsAt is exclusive: ending exactly now is already gone.
    expect(bannerState({ isActive: true, startsAt: null, endsAt: now }, now)).toBe('expired');
  });
});
