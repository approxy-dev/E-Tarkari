# @etarkari/ui — E-Tarkari design system

Single source of truth for design tokens and shared component
primitives across the customer web store, admin console, E-Tarkari
mobile and E-Rider mobile (redesign Phase B).

## Tokens

- `src/tokens.ts` — brand colors (Boss's palette: `#0B5D2E` primary,
  `#1E9E4A` fresh, `#9ACD32` lime, `#D97A16` orange for offers/prices
  only, `#FAF7F0` cream), type scale, 4-pt spacing, radius, elevation,
  44pt tap target, motion, breakpoints.
- `tokens.css` — the same values as `--et-*` CSS variables for
  web/admin. A unit test fails if the two files drift.
- Import in Next apps once from `globals.css`:
  `@import '@etarkari/ui/tokens.css';`

## Components

Same prop shapes on both platforms (`src/props.ts`); every string is a
prop so EN/NE always comes from `@etarkari/shared` i18n, and money
arrives pre-formatted from `@etarkari/shared/money`.

| Component                  | Web (`@etarkari/ui/web`) | Native (`@etarkari/ui/native`) |
| -------------------------- | ------------------------ | ------------------------------ |
| Button, Input, Chip        | ✓                        | ✓                              |
| Price, Rating, ProductCard | ✓                        | ✓                              |
| StatCard, PackageTimeline  | ✓                        | ✓                              |
| Skeleton, EmptyState       | ✓                        | ✓                              |
| Card                       | ✓                        | — (use StatCard/View)          |

Shared logic (`discountPercent`, `ratingStars`, `timelineStates`,
`progressFraction`) lives in `src/logic.ts` so badges and timeline
states mean the same thing everywhere.

## Gallery

`gallery/index.html` is a static token/component gallery (Kathmandu
demo data). Open it in a browser, or screenshot it for design review.

## Rules

- Orange is offers/prices/COD alerts only; small orange text uses
  `orangeText` for WCAG AA. Lime never carries text.
- Nothing interactive is smaller than the 44pt tap target.
- No hardcoded user-visible strings in components — props only.
