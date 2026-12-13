import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../constants';
import en from './locales/en.json';
import ne from './locales/ne.json';
// The check script is dependency-free Node; its pure helpers are imported
// directly so the tests exercise the exact code `pnpm shared:check-i18n`
// runs in CI.
// @ts-expect-error -- plain .mjs script, no type declarations by design
import { findErrorDictionaryProblems, parseErrorCodes } from '../../scripts/check-i18n.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('shared:check-i18n', () => {
  it('parses exactly the ERROR_CODES the constants module exports', () => {
    const source = readFileSync(path.resolve(here, '..', 'constants', 'index.ts'), 'utf8');
    expect(parseErrorCodes(source)).toEqual([...ERROR_CODES]);
  });

  it('passes on the committed dictionaries', () => {
    expect(findErrorDictionaryProblems([...ERROR_CODES], { en: en.errors, ne: ne.errors })).toEqual(
      [],
    );
  });

  it('fails when a code lacks a Nepali string', () => {
    const problems = findErrorDictionaryProblems(['NOT_FOUND', 'RATE_LIMITED'], {
      en: { NOT_FOUND: 'Not found.', RATE_LIMITED: 'Slow down.' },
      ne: { NOT_FOUND: 'भेटिएन।' },
    }) as string[];
    expect(problems).toEqual(['ne: errors.RATE_LIMITED is missing or empty']);
  });

  it('fails on empty strings and orphan keys in either language', () => {
    const problems = findErrorDictionaryProblems(['NOT_FOUND'], {
      en: { NOT_FOUND: '   ', RENAMED_AWAY: 'Old string.' },
      ne: { NOT_FOUND: 'भेटिएन।' },
    }) as string[];
    expect(problems).toContain('en: errors.NOT_FOUND is missing or empty');
    expect(problems).toContain('en: errors.RENAMED_AWAY has no matching error code (orphan)');
  });

  it('refuses to parse a constants file whose ERROR_CODES shape changed', () => {
    expect(() => parseErrorCodes('export const ERROR_CODES = buildCodes();')).toThrow(
      /could not find/,
    );
    expect(() => parseErrorCodes('export const ERROR_CODES = [] as const;')).toThrow(/empty/);
  });
});
