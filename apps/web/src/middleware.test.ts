import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, middleware } from './middleware';

/**
 * Locale middleware vs the same-origin API proxy (Render pilot):
 * `/api/v1/*` on the web host is rewritten to the API service, so it
 * must never be locale-redirected to `/en/api/v1/*` — that 307 would
 * break every API call and the Strict session cookies with it.
 */
describe('middleware', () => {
  it('passes /api/v1/* through untouched for the rewrite proxy', () => {
    for (const path of ['/api/v1', '/api/v1/app/config', '/api/v1/auth/web/otp/verify']) {
      const response = middleware(new NextRequest(`https://web.example.test${path}`));
      expect(response.status).toBe(200);
      expect(response.headers.get('location')).toBeNull();
    }
  });

  it('still locale-redirects unprefixed pages', () => {
    const response = middleware(new NextRequest('https://web.example.test/stores'));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/en/stores');
  });

  it('matcher excludes /api/v1 but keeps pages', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/api/v1/app/config')).toBe(false);
    expect(matcher.test('/api/v1')).toBe(false);
    expect(matcher.test('/stores')).toBe(true);
    expect(matcher.test('/en/stores')).toBe(true);
    // A page slug merely starting with the letters stays matched.
    expect(matcher.test('/apiary')).toBe(true);
  });
});
