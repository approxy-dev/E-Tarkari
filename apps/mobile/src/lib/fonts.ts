import { useFonts } from 'expo-font';
import {
  Baloo2_600SemiBold,
  Baloo2_700Bold,
  Baloo2_800ExtraBold,
} from '@expo-google-fonts/baloo-2';
import {
  Mukta_400Regular,
  Mukta_600SemiBold,
  Mukta_700Bold,
  Mukta_800ExtraBold,
} from '@expo-google-fonts/mukta';
import { nativeFontDisplay, nativeFontFamily } from '@etarkari/ui';

/**
 * Brand type pairing (Boss order 2026-12-24): Baloo 2 display +
 * Mukta body, the same faces as web/admin. Both Ek Type, SIL OFL
 * 1.1, full Latin + Devanagari. Faces come from the
 * @expo-google-fonts packages (bundled by Metro at build time),
 * registered as two families with declared weights so existing
 * fontWeight styles pick the right cut. Root layout holds splash
 * until loaded; src/components/text.tsx applies families.
 */
export function useAppFonts(): [boolean, Error | null] {
  return useFonts([
    {
      fontFamily: nativeFontFamily,
      fontDefinitions: [
        { path: Mukta_400Regular, weight: 400 },
        { path: Mukta_600SemiBold, weight: 600 },
        { path: Mukta_700Bold, weight: 700 },
        { path: Mukta_800ExtraBold, weight: 800 },
      ],
    },
    {
      fontFamily: nativeFontDisplay,
      fontDefinitions: [
        { path: Baloo2_600SemiBold, weight: 600 },
        { path: Baloo2_700Bold, weight: 700 },
        { path: Baloo2_800ExtraBold, weight: 800 },
      ],
    },
  ]);
}
