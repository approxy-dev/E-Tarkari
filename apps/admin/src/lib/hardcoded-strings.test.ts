import { describe, expect, it } from 'vitest';
import { findHardcodedStrings } from '../../scripts/check-hardcoded-strings.mjs';

describe('findHardcodedStrings (T9.01 gate, pattern from T8.01)', () => {
  it('catches a planted JSX text string', () => {
    const source = `export function Page() {\n  return <p>Store dashboard</p>;\n}`;
    const violations = findHardcodedStrings(source, 'planted.tsx');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.kind).toBe('jsx-text');
  });

  it('catches literal user-visible props', () => {
    const source = `export function Page() { return <input placeholder="Email" aria-label="खोज्नुहोस्" />; }`;
    const kinds = findHardcodedStrings(source, 'planted.tsx').map((v) => v.kind);
    expect(kinds).toContain('prop:placeholder');
    expect(kinds).toContain('prop:aria-label');
  });

  it('passes dictionary-driven JSX', () => {
    const source = [
      `export function Page({ t }: Props) {`,
      `  return <section><h1>{t('console.nav.dashboard')}</h1></section>;`,
      `}`,
    ].join('\n');
    expect(findHardcodedStrings(source, 'clean.tsx')).toEqual([]);
  });
});
