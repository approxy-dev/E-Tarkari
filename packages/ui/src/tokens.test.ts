import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colors, radius, spacing, tapTarget } from './tokens';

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
});
