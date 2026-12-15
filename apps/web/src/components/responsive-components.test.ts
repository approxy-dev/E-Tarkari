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
    expect(source).toMatch(/secondaryButtonClass =\s*\n?\s*'inline-flex min-h-10/);
    expect(source).toMatch(/primaryButtonClass =\s*\n?\s*'inline-flex min-h-10/);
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
    expect(read('footer.tsx')).toContain('inline-flex min-h-10 items-center py-2');
    expect(read('product-card.tsx')).toContain('flex min-h-10 items-center hover:underline');
  });
});
