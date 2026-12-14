/**
 * Legal pages (T11.08): terms, privacy and the refund/COD policy,
 * bilingual from the shared dictionaries (`web.legal.*`), drafted
 * from the system's actual behaviour (docs/policy-signoff.md lists
 * every default the copy states). The text is DRAFT pending owner /
 * legal sign-off — that status lives here, in the page metadata
 * and in docs/nepali-review.md + docs/policy-signoff.md, not as a
 * visible banner Boss has not asked for. Do not remove the draft
 * marker without the sign-off recorded in those docs.
 */
export const LEGAL_DRAFT_STATUS = 'draft-pending-owner-signoff';

export type LegalDocument = 'terms' | 'privacy' | 'refund';

export const LEGAL_ROUTES: ReadonlyArray<{ document: LegalDocument; route: string }> = [
  { document: 'terms', route: '/terms' },
  { document: 'privacy', route: '/privacy' },
  { document: 'refund', route: '/refund' },
];

/**
 * Section keys per document, in reading order. The dictionary holds
 * `web.legal.<document>.s<N>Title` / `s<N>Body`; this list is the
 * page's table of contents, and legal.test.ts pins it to the
 * dictionary so a section cannot exist unrendered (or render as a
 * raw key) in either language.
 */
export const LEGAL_SECTIONS: Readonly<Record<LegalDocument, readonly number[]>> = {
  terms: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  privacy: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  refund: [1, 2, 3, 4, 5, 6, 7],
};

export function legalRoute(document: LegalDocument): string {
  return LEGAL_ROUTES.find((entry) => entry.document === document)?.route ?? '/terms';
}
