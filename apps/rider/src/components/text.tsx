import { createContext, useContext } from 'react';
import {
  StyleSheet,
  Text as RNText,
  TextInput as RNTextInput,
  type TextInputProps,
  type TextProps,
  type TextStyle,
} from 'react-native';
import { theme } from '../lib/theme';

/**
 * Default brand typography for every screen (Boss order
 * 2026-12-24): import `Text`/`TextInput` from here instead of
 * react-native. React Native has no global text style and
 * `Text.defaultProps` is gone in React 19, so this wrapper is the
 * one place the pairing is applied:
 *
 * - Body/UI text is Mukta (`theme.fontSans`).
 * - Heading-sized bold text (fontSize ≥ 19 and fontWeight ≥ 700 —
 *   screen titles, hero, brand name, section titles, big prices)
 *   is Baloo 2 (`theme.fontDisplay`), mirroring web/admin where
 *   h1–h3 are Baloo 2.
 * - An explicit `fontFamily` in a style always wins.
 * - Nested `Text` that sets no size/weight of its own inherits
 *   the surrounding family instead of resetting to Mukta.
 *
 * Faces are loaded by `useAppFonts` (lib/fonts.ts) behind the
 * splash screen in the root layout.
 */
const FontAncestorContext = createContext<string | null>(null);

function weightValue(weight: TextStyle['fontWeight']): number {
  if (weight === 'bold') return 700;
  if (weight === 'normal' || weight === undefined) return 400;
  const parsed = Number(weight);
  return Number.isNaN(parsed) ? 400 : parsed;
}

function resolveFamily(flat: TextStyle | undefined, ancestor: string | null): string {
  if (flat?.fontFamily !== undefined) return flat.fontFamily;
  const setsOwnType = flat?.fontSize !== undefined || flat?.fontWeight !== undefined;
  if (!setsOwnType && ancestor !== null) return ancestor;
  const isHeading =
    typeof flat?.fontSize === 'number' &&
    flat.fontSize >= 19 &&
    weightValue(flat.fontWeight) >= 700;
  return isHeading ? theme.fontDisplay : theme.fontSans;
}

export function Text(props: TextProps) {
  const ancestor = useContext(FontAncestorContext);
  const flat = StyleSheet.flatten(props.style) as TextStyle | undefined;
  const fontFamily = resolveFamily(flat, ancestor);
  return (
    <FontAncestorContext.Provider value={fontFamily}>
      <RNText {...props} style={[{ fontFamily }, props.style]} />
    </FontAncestorContext.Provider>
  );
}

export function TextInput(props: TextInputProps) {
  return <RNTextInput {...props} style={[{ fontFamily: theme.fontSans }, props.style]} />;
}
