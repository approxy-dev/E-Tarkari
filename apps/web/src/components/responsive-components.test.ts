import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Source-level regressions from the 2026-12-15 responsive audit:
 * tap targets under 44px on small screens that pure-logic unit
 * tests cannot see. Pins the shared classes and worst clusters.
 */
const read = (file: string) => readFileSync(path.resolve(__dirname, file), 'utf8');

describe('tap targets (2026-12-15 audit)', () => {
  it('shared web button classes are at least 44px tall', () => {
    const source = read('discovery-states.tsx');
    expect(source).toMatch(/secondaryButtonClass =\s*\n?\s*'inline-flex min-h-11/);
    expect(source).toMatch(/primaryButtonClass =\s*\n?\s*'inline-flex min-h-11/);
  });

  it('store category chips and the auth page-switch link are at least 44px', () => {
    expect(read('store-list.tsx')).toContain('inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full');
    // Login/register are separate pages now (no mode toggle); the link
    // between them below the send button keeps the 44px tap target.
    expect(read('auth-form.tsx')).toContain('inline-flex min-h-11 items-center px-2 py-2');
  });

  it('cart steppers are 44px and delete/clear are at least 44px', () => {
    // Design pass 2026-12-23: stepper buttons grew 40px -> 44px.
    expect(read('cart-lines.tsx')).toContain('flex h-11 w-11 items-center');
    expect(read('quantity-stepper.tsx')).toContain('flex h-[52px] w-11 items-center');
    expect(read('cart-lines.tsx')).not.toContain('h-10 w-10');
    expect(read('cart-lines.tsx')).not.toContain('h-9 w-9');
    expect(read('cart-drawer.tsx')).toContain(
      'inline-flex min-h-11 items-center rounded-md px-2 py-1 text-sm font-medium text-danger-700',
    );
  });

  it('footer and product-name links are at least 44px', () => {
    expect(read('footer.tsx')).toContain('inline-flex min-h-11 items-center text-white/85');
    expect(read('product-card.tsx')).toContain('flex min-h-11 items-center hover:underline');
  });
});

describe('compact small-screen header (2026-12-15 audit)', () => {
  it('header uses two ordered rows below sm and compact language labels', () => {
    const header = read('header.tsx');
    // Redesign Phase C shell: wrapping green bar, search drops to a
    // full-width row on small screens, mark stays in its white tile.
    expect(header).toContain('flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2');
    expect(header).toContain('order-4 w-full min-w-0 lg:order-none');
    expect(header).toContain('logo-pin.svg');
    const switcher = read('language-switcher.tsx');
    expect(switcher).toContain("target === 'en' ? 'EN' : 'ने'");
    expect(switcher).toContain('aria-label={t(`web.languageNames.${target}`)}');
  });
});

describe('home nearby-stores overflow (Phase G visual QA)', () => {
  it('stores rail can shrink below content at 320px', () => {
    const home = read('../app/[locale]/page.tsx');
    // Design pass 2026-12-23: stores moved into a rail beside flash
    // deals. The flash+rail grid keeps a minmax(0,1fr) column and
    // rail rows keep min-w-0 so nothing sizes to max-content.
    expect(home).toContain('xl:grid-cols-[minmax(0,1fr)_380px]');
    expect(home).toContain('flex min-w-0 items-center gap-3.5 rounded-lg py-3.5');
  });
});
