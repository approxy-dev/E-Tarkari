import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Source-level regressions from extended perspective testing. These
 * pin classes of bug that unit tests of pure logic cannot see:
 * API-relative image URLs rendered raw (they resolve against the
 * console origin and 404), a duplicated page heading, and a heading
 * level skip in the catalog form.
 */

const COMPONENTS_DIR = path.resolve(__dirname, '../components');

function componentSources(): Array<{ file: string; source: string }> {
  return readdirSync(COMPONENTS_DIR)
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => ({ file, source: readFileSync(path.join(COMPONENTS_DIR, file), 'utf8') }));
}

describe('console image URLs', () => {
  it('every dynamic img src goes through resolveImageUrl', () => {
    const offenders: string[] = [];
    for (const { file, source } of componentSources()) {
      for (const match of source.matchAll(/src=\{([^}]+)\}/g)) {
        const expr = match[1] ?? '';
        if (!expr.includes('resolveImageUrl')) offenders.push(`${file}: src={${expr}}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('queues page heading', () => {
  it('the page variant does not repeat the shell title/subtitle', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'admin-queues.tsx'), 'utf8');
    // Exact-design sheet: AdminQueuesPage renders SheetHeader once;
    // the cards component must only head itself on the dashboard.
    expect(source).toContain('<SheetHeader');
    expect(source).toContain("heading === 'page'");
  });
});

describe('catalog form headings', () => {
  it('product and variant forms open at H2 under the page H1', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'catalog.tsx'), 'utf8');
    expect(source).toContain('<h1');
    expect(source).not.toMatch(/<h[34][^>]*>\s*\{t\(\s*mode === 'create'/);
  });
});

describe('responsive overflow regressions (2026-12-15 audit)', () => {
  it('store picker select can shrink below its longest option at 320px', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'console-shell.tsx'), 'utf8');
    // Exact-design sheet: the store picker lives in the sidebar and
    // the select can shrink below its longest option.
    expect(source).toMatch(/<select[\s\S]*?className="[^"]*w-full min-w-0[^"]*"/);
  });

  it('store-form image row wraps instead of clipping the remove button', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'store-form.tsx'), 'utf8');
    expect(source).toContain('flex flex-wrap items-center gap-3');
  });

  it('default-image picker tiles do not balloon on desktop', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'default-image-picker.tsx'), 'utf8');
    expect(source).toContain('lg:grid-cols-6');
    expect(source).toContain('xl:grid-cols-8');
  });
});

describe('tap targets (2026-12-15 audit)', () => {
  it('shared secondary button is at least 40px tall', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'auth-shell.tsx'), 'utf8');
    expect(source).toMatch(/secondaryButtonClassName =\s*\n?\s*'inline-flex min-h-10/);
    const css = readFileSync(path.resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/\.sheet-btn \{[\s\S]*?min-h-10/);
  });

  it('catalog row actions are at least 40px tall', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'catalog.tsx'), 'utf8');
    expect(source).not.toContain('className="text-sm font-medium text-brand-800 underline"');
    expect(source).not.toContain('className="text-sm font-medium text-danger-700 underline"');
    expect(source).toContain('inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-sm font-semibold');
  });
});

describe('compact small-screen console header (2026-12-15 audit)', () => {
  it('store picker takes its own row below sm with an aria-label', () => {
    const source = readFileSync(path.join(COMPONENTS_DIR, 'console-shell.tsx'), 'utf8');
    expect(source).toContain("aria-label={t('console.shell.storePicker')}");
    // Exact-design sheet: logo mark tile in the dark-green sidebar.
    expect(source).toContain('/brand/logo-mark.svg');
    expect(source).toContain('#0a4a26');
  });
});
