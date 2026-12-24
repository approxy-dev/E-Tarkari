import { Inter, Mukta } from 'next/font/google';

/**
 * Sheet type match (Boss admin sheets 2026-12-23, exact pass
 * 2026-12-24): the sheets are set in a neutral grotesque — Inter is
 * that face (tight headings, tabular figures, dense tables).
 * Inter has no Devanagari, so Mukta rides directly behind it in the
 * stack: Latin renders Inter exactly like the sheets, Nepali falls
 * through to Mukta glyph-for-glyph instead of a system face.
 * Self-hosted by next/font at build time, `display: swap`.
 */
export const fontSans = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-inter',
});

export const fontDevanagari = Mukta({
  subsets: ['latin', 'devanagari'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-mukta',
});

/** Both variable classes for the root `<html>` element. */
export const fontVariables = `${fontSans.variable} ${fontDevanagari.variable}`;
