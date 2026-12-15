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

describe('brand contrast tokens (WCAG AA)', () => {
  // Small price/offer text uses accent-700, never the harvest orange
  // itself (#D97A16 is 3.11:1 on white); white text sits on brand-600
  // (dark green), never brand-500 fresh (#1E9E4A is 3.47:1). Pin the
  // token values by computing the ratios from globals.css so a
  // palette tweak cannot silently drop below AA for normal text.
  const css = readFileSync(path.resolve(__dirname, '../app/globals.css'), 'utf8');
  // Since redesign Phase B the brand values live in @etarkari/ui
  // tokens.css and globals.css references them via var(--et-color-*).
  // Resolve through the token file so the AA assertions below pin the
  // actual shipped values, whichever file spells them.
  const tokensCss = readFileSync(
    path.resolve(__dirname, '../../../../packages/ui/tokens.css'),
    'utf8',
  );
  const token = (name: string): string => {
    const direct = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
    if (direct?.[1]) return direct[1];
    const ref = new RegExp(`--color-${name}:\\s*var\\((--et-color-[a-z-]+)\\)`).exec(css);
    const resolved = ref?.[1]
      ? new RegExp(`${ref[1]}:\\s*(#[0-9a-fA-F]{6})`).exec(tokensCss)
      : null;
    if (!resolved?.[1]) throw new Error(`missing token ${name}`);
    return resolved[1];
  };
  const luminance = (hex: string): number => {
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r = 0, g = 0, b = 0] = channels.map((c) =>
      c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
  };

  it('accent-700 text clears AA on white, cream and accent-100', () => {
    const accentText = token('accent-700');
    expect(ratio(accentText, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(ratio(accentText, token('brand-cream'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(accentText, token('accent-100'))).toBeGreaterThanOrEqual(4.5);
  });

  it('white text on brand-600 clears AA; brand orange/fresh stay non-text', () => {
    expect(ratio('#ffffff', token('brand-600'))).toBeGreaterThanOrEqual(4.5);
    // Documented as large/badge/background only — if these ever clear
    // AA the globals.css usage note should be revisited, not the test
    // silently loosened.
    expect(ratio(token('accent-500'), '#ffffff')).toBeLessThan(4.5);
    expect(ratio('#ffffff', token('brand-500'))).toBeLessThan(4.5);
  });
});
