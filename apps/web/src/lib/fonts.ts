import { Baloo_2, Mukta } from 'next/font/google';

/**
 * Brand type pairing (Boss order 2026-12-24): Baloo 2 display +
 * Mukta body. Both are Ek Type designs with full Latin + Devanagari
 * coverage (incl. ₹), SIL OFL 1.1, so English and Nepali share one
 * voice on every surface instead of Nepali falling back to a system
 * face. Baloo 2's rounded market warmth carries headings/brand;
 * Mukta stays clean and compact for body, prices and tables.
 * Hind was the alternative body face: also Devanagari+Latin, but
 * more generic, no 800 weight, and a weaker match for Baloo 2.
 *
 * Self-hosted by next/font at build time (no Google request at
 * runtime), `display: swap`, latin + devanagari subsets only.
 * CSS variables feed `--font-sans` / `--font-display` in globals.css
 * (Tailwind `font-sans` / `font-display` utilities).
 */
export const fontSans = Mukta({
  subsets: ['latin', 'devanagari'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-mukta',
});

/** Variable font (wght 400–800); headings use 600–800. */
export const fontDisplay = Baloo_2({
  subsets: ['latin', 'devanagari'],
  display: 'swap',
  variable: '--font-baloo-2',
});

/** Both variable classes for the root `<html>` element. */
export const fontVariables = `${fontSans.variable} ${fontDisplay.variable}`;
