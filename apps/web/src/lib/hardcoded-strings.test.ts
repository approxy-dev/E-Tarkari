import { describe, expect, it } from 'vitest';
import { findHardcodedStrings } from '../../scripts/check-hardcoded-strings.mjs';

describe('findHardcodedStrings (T8.01 gate)', () => {
  it('catches a planted JSX text string', () => {
    const source = `export function Page() {\n  return <p>Fresh vegetables daily</p>;\n}`;
    const violations = findHardcodedStrings(source, 'planted.tsx');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.kind).toBe('jsx-text');
    expect(violations[0]?.text).toBe('Fresh vegetables daily');
    expect(violations[0]?.line).toBe(2);
  });

  it('catches Nepali JSX text and literal user-visible props', () => {
    const source = [
      `export function Page() {`,
      `  return <input placeholder="Search tomato" aria-label="खोज्नुहोस्" />;`,
      `}`,
      `export function Banner() { return <h1>ताजा तरकारी</h1>; }`,
    ].join('\n');
    const kinds = findHardcodedStrings(source, 'planted.tsx').map((v) => v.kind);
    expect(kinds).toContain('prop:placeholder');
    expect(kinds).toContain('prop:aria-label');
    expect(kinds).toContain('jsx-text');
  });

  it('catches a string literal rendered as a JSX child', () => {
    const source = `export function Page() { return <p>{'Order now'}</p>; }`;
    expect(findHardcodedStrings(source, 'planted.tsx')).toHaveLength(1);
  });

  it('passes dictionary-driven JSX, symbols and code comparisons', () => {
    const source = [
      `interface Actions { refresh: () => Promise<boolean>; logout: () => Promise<void> }`,
      `export function Page({ t, count }: Props) {`,
      `  const many = count > 3 && count < 10;`,
      `  return (`,
      `    <section>`,
      `      <h1>{t('web.home.heroTitle')}</h1>`,
      `      <p>{t('order.cod')}{' · '}{t('order.esewa')}</p>`,
      `      <button aria-label={t('common.close')}><span aria-hidden="true">×</span></button>`,
      `      {many ? <p>{count}</p> : null}`,
      `    </section>`,
      `  );`,
      `}`,
    ].join('\n');
    expect(findHardcodedStrings(source, 'clean.tsx')).toEqual([]);
  });
});
