import { describe, expect, it } from 'vitest';
import { dictionaries } from '@etarkari/shared/i18n';
import { translatorFor } from './i18n';
import { LEGAL_DRAFT_STATUS, LEGAL_ROUTES, LEGAL_SECTIONS, legalRoute } from './legal';
import { SITEMAP_STATIC_ROUTES } from './seo';

/**
 * Legal pages (T11.08): the section lists must match the dictionary
 * exactly in both languages — a section added to the copy but not
 * the list would silently never render, and a list entry without
 * copy would render a raw key on a legal page.
 */
describe('legal documents', () => {
  it('routes terms, privacy and refund', () => {
    expect(LEGAL_ROUTES.map((entry) => entry.route)).toEqual(['/terms', '/privacy', '/refund']);
    expect(legalRoute('privacy')).toBe('/privacy');
  });

  it('section lists match the dictionary in en and ne, no orphans', () => {
    for (const language of ['en', 'ne'] as const) {
      const legal = dictionaries[language].web.legal;
      for (const { document } of LEGAL_ROUTES) {
        const copy = legal[document] as unknown as Record<string, string>;
        const expected = ['title', 'description'];
        for (const section of LEGAL_SECTIONS[document]) {
          expected.push(`s${section}Title`, `s${section}Body`);
        }
        expect(Object.keys(copy).sort(), `${language}:${document}`).toEqual(expected.sort());
        for (const value of Object.values(copy)) {
          expect(value.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('renders real copy in both languages, never a raw key', () => {
    for (const locale of ['en', 'ne'] as const) {
      const t = translatorFor(locale);
      for (const { document } of LEGAL_ROUTES) {
        expect(t(`web.legal.${document}.title`)).not.toContain('web.legal');
        for (const section of LEGAL_SECTIONS[document]) {
          expect(t(`web.legal.${document}.s${section}Body`).length).toBeGreaterThan(40);
        }
      }
    }
    expect(translatorFor('en')('web.legal.terms.title')).toBe('Terms of Service');
    expect(translatorFor('ne')('web.legal.privacy.title')).toBe('गोपनीयता नीति');
  });

  it('states the defaults the policy sign-off sheet lists', () => {
    const en = translatorFor('en');
    // Weight tolerance 5% (weight_tolerance_pct) and wallet top-up
    // bounds are stated in the copy; if a default changes, this
    // test is the tripwire that forces the copy to change with it.
    expect(en('web.legal.terms.s4Body')).toContain('5%');
    expect(en('web.legal.refund.s1Body')).toContain('5%');
    expect(en('web.legal.terms.s5Body')).toContain('Rs 10');
    expect(en('web.legal.terms.s5Body')).toContain('Rs 100,000');
  });

  it('is marked draft pending sign-off, and listed in the sitemap', () => {
    expect(LEGAL_DRAFT_STATUS).toBe('draft-pending-owner-signoff');
    const routes = SITEMAP_STATIC_ROUTES.map((entry) => entry.route);
    for (const { route } of LEGAL_ROUTES) expect(routes).toContain(route);
  });
});
