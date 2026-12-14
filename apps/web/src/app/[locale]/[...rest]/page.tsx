import { notFound } from 'next/navigation';

/**
 * Catch-all so unmatched paths under a locale render the localised
 * `not-found.tsx` inside the locale layout. Without it, Next serves its
 * built-in root 404 (English, unstyled) for unknown URLs — including the
 * `/en/__not-found` rewrite middleware uses for unsupported locales.
 * Real pages added by later tasks take precedence over this segment.
 */
export default function CatchAllPage(): never {
  notFound();
}
