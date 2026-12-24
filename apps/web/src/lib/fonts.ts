import { Hind, Inter } from 'next/font/google';

/**
 * Sheet type match (Boss design sheets 2026-12-23, exact pass
 * 2026-12-24): the sheets are set in a clean, tight grotesque —
 * bold 700 headings with slight negative tracking, regular/medium
 * body, tabular money — not a rounded display face. Inter is that
 * face for Latin (headings, body, prices, tables); Hind carries
 * Devanagari in the same voice (Inter has no Devanagari), so
 * Nepali never falls back to a system face. Both OFL, self-hosted
 * by next/font at build time (no Google request at runtime),
 * `display: swap`, latin + devanagari subsets only.
 *
 * CSS variables feed `--font-sans` / `--font-display` in
 * globals.css: Inter first, Hind immediately after, so Latin
 * glyphs render Inter and Devanagari glyphs render Hind within
 * the same line (e.g. "Spinach (Palungo) · पालुङ्गो साग").
 */
export const fontSans = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-inter',
});

export const fontDevanagari = Hind({
  subsets: ['latin', 'devanagari'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-hind',
});

/** Both variable classes for the root `<html>` element. */
export const fontVariables = `${fontSans.variable} ${fontDevanagari.variable}`;
