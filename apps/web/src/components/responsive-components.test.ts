import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Source-level regressions from the 2026-12-15 responsive audit:
 * tap targets under 40px on small screens that pure-logic unit
 * tests cannot see. Pins the shared classes and worst clusters.
 */
const read = (file: string) => readFileSync(path.resolve(__dirname, file), 'utf8');

describe('tap targets (2026-12-15 audit)', () => {
  it('shared web button classes are at least 40px tall', () => {
    const source = read('discovery-states.tsx');
    expect(source).toMatch(/secondaryButtonClass =\s*\n?\s*'inline-flex min-h-11/);
    expect(source).toMatch(/primaryButtonClass =\s*\n?\s*'inline-flex min-h-11/);
  });

  it('store category chips and login mode toggles are at least 40px', () => {
    expect(read('store-list.tsx')).toContain('inline-flex min-h-10 items-center rounded-full');
    expect(read('login-form.tsx')).toContain('min-h-10 rounded-lg border px-4 py-2');
  });

  it('cart steppers are 40px and delete/clear are at least 40px', () => {
    expect(read('cart-lines.tsx')).toContain('flex h-10 w-10 items-center');
    expect(read('cart-lines.tsx')).not.toContain('h-9 w-9');
    expect(read('cart-drawer.tsx')).toContain(
      'inline-flex min-h-10 items-center rounded-md px-2 py-1 text-sm font-medium text-danger-700',
    );
  });

  it('footer and product-name links are at least 40px', () => {
    expect(read('footer.tsx')).toContain('inline-flex min-h-10 items-center py-1.5');
    expect(read('product-card.tsx')).toContain('flex min-h-10 items-center hover:underline');
  });
});

describe('compact small-screen header (2026-12-15 audit)', () => {
  it('header uses two ordered rows below sm and compact language labels', () => {
    const header = read('header.tsx');
    // Redesign Phase C shell: wrapping green bar, search drops to a
    // full-width row on small screens, mark stays in its white tile.
    expect(header).toContain('flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5');
    expect(header).toContain('order-4 w-full min-w-0 lg:order-none');
    expect(header).toContain('logo-mark.png');
    const switcher = read('language-switcher.tsx');
    expect(switcher).toContain("target === 'en' ? 'EN' : 'ने'");
    expect(switcher).toContain('aria-label={t(`web.languageNames.${target}`)}');
  });
});

describe('home nearby-stores overflow (Phase G visual QA)', () => {
  it('grid declares a base column and cards can shrink below content', () => {
    const home = read('../app/[locale]/page.tsx');
    // Implicit grid column sized to max-content overflowed 320px by
    // 105px; explicit grid-cols-1 + min-w-0 keeps cards in-viewport.
    expect(home).toContain('mt-3 grid grid-cols-1 gap-3 md:grid-cols-2');
    expect(home).toContain('flex min-w-0 items-center gap-3.5 rounded-2xl');
  });
});
