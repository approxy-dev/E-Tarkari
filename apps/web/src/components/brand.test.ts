import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Footer } from './footer';

/**
 * Brand integration (phase8-notes §5.6): the footer carries Boss's logo
 * lockup with localised alt text, and every asset the metadata/manifest
 * point at actually ships in `public/brand/` — a renamed file would
 * otherwise 404 silently as a missing favicon.
 */
const PUBLIC_DIR = path.resolve(__dirname, '../../public');

describe('brand footer', () => {
  it('renders the logo lockup with English alt and tagline', () => {
    const html = renderToString(createElement(Footer, { locale: 'en' }));
    expect(html).toContain('logo-primary.png');
    expect(html).toContain('E-Tarkari — From Farm to Your Door');
    expect(html).toContain('Fresh vegetable delivery for Nepal.');
  });

  it('renders the logo lockup with Nepali alt and tagline', () => {
    const html = renderToString(createElement(Footer, { locale: 'ne' }));
    expect(html).toContain('logo-primary.png');
    expect(html).toContain('ई-तरकारी — खेतदेखि तपाईंको ढोकासम्म');
  });

  it('links help and the legal pages in the page locale (T11.08)', () => {
    const en = renderToString(createElement(Footer, { locale: 'en' }));
    for (const route of ['/en/help', '/en/terms', '/en/privacy', '/en/refund']) {
      expect(en).toContain(`href="${route}"`);
    }
    expect(en).toContain('Terms of Service');
    expect(en).toContain('Privacy Policy');
    const ne = renderToString(createElement(Footer, { locale: 'ne' }));
    for (const route of ['/ne/help', '/ne/terms', '/ne/privacy', '/ne/refund']) {
      expect(ne).toContain(`href="${route}"`);
    }
    expect(ne).toContain('गोपनीयता नीति');
  });
});

describe('brand assets', () => {
  it('ships every referenced logo/icon file, non-empty', () => {
    for (const file of [
      'brand/logo-primary.png',
      'brand/logo-mark.png',
      'brand/favicon-32.png',
      'brand/favicon-48.png',
      'brand/apple-touch-icon.png',
      'brand/icon-192.png',
      'brand/icon-512.png',
      'brand/og-image.png',
    ]) {
      const full = path.join(PUBLIC_DIR, file);
      expect(existsSync(full), file).toBe(true);
      expect(statSync(full).size, file).toBeGreaterThan(0);
    }
  });

  it('manifest icons resolve to shipped files with brand colours', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8'),
    );
    expect(manifest.theme_color).toBe('#0B5D2E');
    expect(manifest.background_color).toBe('#FAF7F0');
    for (const icon of manifest.icons as Array<{ src: string }>) {
      expect(existsSync(path.join(PUBLIC_DIR, icon.src)), icon.src).toBe(true);
    }
  });
});
