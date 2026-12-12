# ADR 0004: Bilingual by construction

- **Date:** 2026-12-12
- **Status:** Accepted

## Context

Every user-visible string must exist in English and Nepali. If translation is a
later pass, it becomes a permanent backlog item, and screens ship with English
only. Colour and font choices also need Devanagari to render correctly from day
one, otherwise the layout is designed against the wrong metrics.

## Decision

Bilingual text is a compile-time and test-time constraint, not a review habit.

- All message keys live in `packages/shared/src/i18n/locales/en.json` and
  `ne.json`. Components import `t()` from `@etarkari/shared/i18n`. No hardcoded
  user-facing string in any app.
- `MessageKey` is a union type derived from the English catalogue, so a typo in
  a key is a TypeScript error, not a blank label at runtime.
- `i18n.test.ts` asserts the two catalogues have **identical key sets**. Adding
  an English string without its Nepali counterpart fails CI.
- Nepali digits are a display option (`digits.ts`), not a separate data format.
  Storage stays ASCII; formatting happens at the edge.
- The UI font stack leads with **Noto Sans Devanagari** so both scripts share a
  consistent baseline and line height.

## Consequences

- A new screen costs two strings, always. That is the intended friction.
- Error codes are stable identifiers in `shared/constants`, mapped to both
  languages at the edge. The API returns a code, never a sentence, so a client
  can always translate.
- Money and quantities format through `shared` so Nepali digit conversion and
  lakh/crore grouping apply uniformly.

## Alternatives rejected

- **i18n library per app (i18next, next-intl):** rejected for Phase 0. Three
  separate configurations would drift. A typed catalogue in the shared package
  gives the same guarantee with one source of truth. Revisit if pluralisation
  or runtime locale switching grows complex.
- **Database-side translations:** rejected. Translating UI strings belongs in
  the UI layer; the database stores `name_en`/`name_ne` only for domain data.
