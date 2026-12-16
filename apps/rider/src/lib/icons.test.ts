import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Phone-test regression (2026-12-16): tab-bar icons rendered as
 * tofu boxes on a real device — no tabBarIcon was set and no icon
 * font is bundled. Icons are now View-drawn (components/icons).
 * These source scans keep every tab iconed and keep glyph/emoji
 * icons (♥ ★ ✓ ● …) out of the app UI, where device fonts may
 * not carry them.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

const GLYPH_ICONS = /[♥♡✓✔★☆●○]/u;

describe('drawn icons, no tofu glyphs', () => {
  it('every tab screen sets a drawn tabBarIcon', () => {
    const layouts = tsxFiles(path.join(appRoot, 'app')).filter((file) =>
      file.includes(`${path.sep}(tabs)${path.sep}_layout.tsx`),
    );
    expect(layouts.length).toBeGreaterThan(0);
    for (const layout of layouts) {
      const source = readFileSync(layout, 'utf8');
      const screens = source.match(/<Tabs\.Screen/g) ?? [];
      const icons = source.match(/tabBarIcon:/g) ?? [];
      expect(icons.length, layout).toBe(screens.length);
      expect(source).toContain("from '../../../src/components/icons'");
    }
  });

  it('no glyph/emoji icons in app or component sources', () => {
    const files = [
      ...tsxFiles(path.join(appRoot, 'app')),
      ...tsxFiles(path.join(appRoot, 'src', 'components')),
    ].filter((file) => !file.endsWith(`${path.sep}icons.tsx`));
    for (const file of files) {
      expect(GLYPH_ICONS.test(readFileSync(file, 'utf8')), file).toBe(false);
    }
  });
});
