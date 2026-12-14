import { describe, expect, it } from 'vitest';
import en from './locales/en.json';
import ne from './locales/ne.json';
// The audit script is dependency-free Node; its pure helper is imported
// directly so the tests exercise the exact code `pnpm shared:audit-i18n`
// runs in CI (the check-i18n.test.ts pattern).
// @ts-expect-error -- plain .mjs script, no type declarations by design
import { auditDictionaries } from '../../scripts/audit-i18n.mjs';

interface AuditReport {
  counts: {
    enKeys: number;
    neKeys: number;
    notificationTemplates: number;
    neWithDevanagari: number;
    neAllowlistedNoDevanagari: number;
    neAsciiDigitStrings: number;
  };
  defects: string[];
  warnings: string[];
  latinWords: Array<{ word: string; count: number }>;
  glossary: Array<{ term: string; counts: Record<string, number> }>;
}

const audit = auditDictionaries as (dictionaries: { en: unknown; ne: unknown }) => AuditReport;

describe('shared:audit-i18n (T11.08)', () => {
  it('passes on the committed dictionaries with no objective defects', () => {
    const report = audit({ en, ne });
    expect(report.defects).toEqual([]);
    expect(report.counts.enKeys).toBe(report.counts.neKeys);
    expect(report.counts.enKeys).toBeGreaterThan(3000);
    expect(report.counts.notificationTemplates).toBe(34);
    // Every Nepali string is Devanagari or on the justified allowlist.
    expect(report.counts.neWithDevanagari + report.counts.neAllowlistedNoDevanagari).toBe(
      report.counts.neKeys,
    );
  });

  it('fails on an untranslated leftover and a placeholder drift', () => {
    const report = audit({
      en: { a: 'Hello {name}', notifications: {} },
      ne: { a: 'Hello', notifications: {} },
    });
    expect(report.defects.some((defect) => defect.includes('untranslated'))).toBe(true);
    expect(report.defects.some((defect) => defect.includes('placeholders'))).toBe(true);
  });

  it('fails on forbidden glossary variants', () => {
    const report = audit({
      en: { a: 'Rs. {amount}', notifications: {} },
      ne: { a: 'स्टोरमा रू {amount}', notifications: {} },
    });
    expect(report.defects.filter((defect) => defect.includes('glossary'))).toHaveLength(3);
  });

  it('counts glossary variants for the reviewer without failing on them', () => {
    const report = audit({ en, ne });
    const store = report.glossary.find((group) => group.term === 'store');
    expect(store?.counts['स्टोर']).toBe(0);
    expect(store?.counts['पसल']).toBeGreaterThan(200);
    // Latin leftovers are listed, not hidden: KYC/COD are reviewer calls.
    expect(report.latinWords.map(({ word }) => word)).toContain('KYC');
  });
});
