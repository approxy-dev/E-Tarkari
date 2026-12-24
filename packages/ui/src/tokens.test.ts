import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  colors,
  fontDisplay,
  fontFamily,
  nativeFontDisplay,
  nativeFontFamily,
  radius,
  spacing,
  tapTarget,
} from './tokens';

describe('brand tokens', () => {
  it('keeps Boss brand colors exact', () => {
    expect(colors.primary).toBe('#0B5D2E');
    expect(colors.fresh).toBe('#1E9E4A');
    expect(colors.lime).toBe('#9ACD32');
    expect(colors.orange).toBe('#D97A16');
    expect(colors.cream).toBe('#FAF7F0');
  });

  it('keeps every spacing step on the 4-pt grid', () => {
    for (const value of Object.values(spacing)) expect(value % 4).toBe(0);
  });

  it('keeps tap targets at or above 44', () => {
    expect(tapTarget).toBeGreaterThanOrEqual(44);
  });

  it('orders radii controls < cards < panels < sheets', () => {
    expect(radius.control).toBeLessThan(radius.card);
    expect(radius.card).toBeLessThan(radius.panel);
    expect(radius.panel).toBeLessThan(radius.sheet);
  });

  it('tokens.css mirrors every color token (no drift)', () => {
    const css = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8').toLowerCase();
    for (const [name, value] of Object.entries(colors)) {
      const kebab = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      expect(css, `--et-color-${kebab}`).toContain(`--et-color-${kebab}: ${value.toLowerCase()}`);
    }
    expect(css).toContain(`--et-tap-target: ${tapTarget}px`);
  });

  it('pins the Baloo 2 + Mukta pairing (EN + NE, OFL) across surfaces', () => {
    expect(fontFamily).toContain("'Mukta'");
    expect(fontDisplay).toContain("'Baloo 2'");
    // Devanagari-capable fallback for glyphs neither face carries.
    expect(fontFamily).toContain("'Noto Sans Devanagari'");
    expect(fontDisplay).toContain("'Noto Sans Devanagari'");
    expect(nativeFontFamily).toBe('Mukta');
    expect(nativeFontDisplay).toBe('Baloo 2');
    const css = readFileSync(new URL('../tokens.css', import.meta.url), 'utf8');
    expect(css).toContain('--et-font-family:');
    expect(css).toContain("'Mukta'");
    expect(css).toContain('--et-font-display:');
    expect(css).toContain("'Baloo 2'");
  });
});

/** WCAG 2.x relative-luminance contrast ratio. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('WCAG AA contrast (fix 8)', () => {
  it('every text pairing the surfaces use meets 4.5:1', () => {
    const pairings: Array<[string, string, string]> = [
      ['ink on cream', colors.ink, colors.cream],
      ['muted on cream', colors.muted, colors.cream],
      ['muted on surface', colors.muted, colors.surface],
      ['white on primary', colors.onPrimary, colors.primary],
      ['white on deep', colors.onPrimary, colors.deep],
      ['white on freshText', colors.onPrimary, colors.freshText],
      ['white on orangeText', colors.onPrimary, colors.orangeText],
      ['freshText on surface', colors.freshText, colors.surface],
      ['freshText on cream', colors.freshText, colors.cream],
      ['orangeText on surface', colors.orangeText, colors.surface],
      ['orangeText on cream', colors.orangeText, colors.cream],
      ['orangeText on orangeSoft', colors.orangeText, colors.orangeSoft],
      ['deep on lime', colors.deep, colors.lime],
      ['danger on surface', colors.danger, colors.surface],
      ['primary on soft', colors.primary, colors.soft],
    ];
    for (const [name, fg, bg] of pairings) {
      expect(contrast(fg, bg), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('pins the known-failing brand accents as non-text only', () => {
    // If these ever pass 4.5 the token rules above can relax; until
    // then fresh/orange must not carry small text in either direction.
    expect(contrast(colors.onPrimary, colors.fresh)).toBeLessThan(4.5);
    expect(contrast(colors.onPrimary, colors.orange)).toBeLessThan(4.5);
    expect(contrast(colors.fresh, colors.surface)).toBeLessThan(4.5);
    expect(contrast(colors.orange, colors.surface)).toBeLessThan(4.5);
  });
});
