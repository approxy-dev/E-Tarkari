import { Baloo_2, Mukta } from 'next/font/google';

/**
 * Shared brand pairing (packages/ui tokens, same as Expo mobile):
 * Mukta body/UI + Baloo 2 display/headings. Both carry Latin +
 * Devanagari, so EN and NE render in the same faces on web and
 * mobile instead of web-only Inter/Hind. OFL, self-hosted by
 * next/font at build time, `display: swap`.
 */
export const fontSans = Mukta({
  subsets: ['latin', 'devanagari'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-mukta',
});

export const fontDisplay = Baloo_2({
  subsets: ['latin', 'devanagari'],
  weight: ['600', '700', '800'],
  display: 'swap',
  variable: '--font-baloo',
});

/** Both variable classes for the root `<html>` element. */
export const fontVariables = `${fontSans.variable} ${fontDisplay.variable}`;
