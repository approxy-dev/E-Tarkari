import { ORDER_ISSUE_CATEGORIES } from '@etarkari/shared/constants';
import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  issueCategoryLabels,
  issueReportDedupeKey,
  normalizeIssueDescription,
} from './support.rules.js';

describe('support rules (T7.09)', () => {
  it('normalises the description: trims, strips controls, keeps newlines', () => {
    expect(normalizeIssueDescription('  missing spinach  ')).toBe('missing spinach');
    expect(normalizeIssueDescription('line one\nline two\ttabbed')).toBe(
      'line one\nline two\ttabbed',
    );
    expect(normalizeIssueDescription('a\u0000b\u0007c\u007fd')).toBe('abcd');
    // Text made only of controls normalises to empty — the
    // service refuses it like an empty description.
    expect(normalizeIssueDescription('\u0001\u0002 ')).toBe('');
  });

  it('names the dedupe instance order + category + Kathmandu day', () => {
    expect(
      issueReportDedupeKey('11111111-1111-4111-8111-111111111111', 'quality', '2026-12-14'),
    ).toBe('order.issue:11111111-1111-4111-8111-111111111111:quality:2026-12-14');
  });

  it('labels every category in both languages from the shared dictionaries', () => {
    for (const category of ORDER_ISSUE_CATEGORIES) {
      const labels = issueCategoryLabels(category);
      expect(labels.en).toBe(dictionaries.en.support.issueCategory[category]);
      expect(labels.ne).toBe(dictionaries.ne.support.issueCategory[category]);
      expect(labels.en.length).toBeGreaterThan(0);
      expect(labels.ne.length).toBeGreaterThan(0);
      // The label is a translation, not the raw enum spelling.
      expect(labels.en).not.toBe(category);
    }
    expect(Object.keys(dictionaries.en.support.issueCategory).sort()).toEqual(
      [...ORDER_ISSUE_CATEGORIES].sort(),
    );
    expect(Object.keys(dictionaries.ne.support.issueCategory).sort()).toEqual(
      [...ORDER_ISSUE_CATEGORIES].sort(),
    );
  });
});
