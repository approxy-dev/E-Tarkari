import { Baloo_2, Mukta } from 'next/font/google';

/** Brand pairing, same as web/mobile: Mukta body + Baloo 2 display, Latin + Devanagari. */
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
export const fontVariables = `${fontSans.variable} ${fontDisplay.variable}`;
