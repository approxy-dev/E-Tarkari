import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import type { ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_NAME_KEY, APP_TAGLINE_KEY } from '../lib/app-identity';
import { useApp } from '../lib/app-provider';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../lib/theme';

/**
 * Shared building blocks (T10.01): brand surfaces, ≥48dp touch
 * targets, accessibility labels/roles on every control, system
 * fonts (Devanagari-safe on both platforms).
 */

export function Screen({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  // Headerless screens (login, gate, language pick, unsupported):
  // respect notch/home-indicator insets, and centre the content
  // column on tablets by growing the side padding past the cap.
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const sidePadding = Math.max(24, (width - CONTENT_MAX_WIDTH) / 2, insets.left, insets.right);
  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: Math.max(24, insets.top + 12),
          paddingBottom: Math.max(24, insets.bottom + 12),
          paddingHorizontal: sidePadding,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function BrandHeader() {
  const { t } = useApp();
  return (
    <View style={styles.brand}>
      <Text style={styles.brandName} accessibilityRole="header">
        {t(APP_NAME_KEY)}
      </Text>
      <Text style={styles.brandTagline}>{t(APP_TAGLINE_KEY)}</Text>
    </View>
  );
}

interface ButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}

export function PrimaryButton({ label, onPress, disabled, busy }: ButtonProps) {
  const inactive = disabled === true || busy === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: busy === true }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primary,
        inactive && styles.disabled,
        pressed && !inactive && styles.primaryPressed,
      ]}
    >
      {busy === true ? (
        <ActivityIndicator color={theme.onPrimary} />
      ) : (
        <Text style={styles.primaryText}>{label}</Text>
      )}
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress, disabled, busy }: ButtonProps) {
  const inactive = disabled === true || busy === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: busy === true }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondary,
        inactive && styles.disabled,
        pressed && !inactive && styles.secondaryPressed,
      ]}
    >
      {busy === true ? (
        <ActivityIndicator color={theme.primary} />
      ) : (
        <Text style={styles.secondaryText}>{label}</Text>
      )}
    </Pressable>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <View style={styles.errorBanner} accessibilityRole="alert">
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

/** Non-error notice (e.g. signed into an existing account). */
export function InfoBanner({ message }: { message: string }) {
  return (
    <View style={styles.infoBanner} accessibilityRole="alert">
      <Text style={styles.infoText}>{message}</Text>
    </View>
  );
}

/**
 * en/ne toggle; labels are the languages' own names in both
 * locales. `onSelect` overrides the plain locale switch (the
 * account hub saves the choice to the profile as well, T10.05).
 */
export function LanguageToggle({ onSelect }: { onSelect?: (locale: 'en' | 'ne') => void } = {}) {
  const { locale, setLocale, t } = useApp();
  const select = onSelect ?? setLocale;
  return (
    <View style={styles.toggleRow} accessibilityLabel={t('common.language')}>
      {(['en', 'ne'] as const).map((option) => {
        const selected = locale === option;
        const label = t(`web.languageNames.${option}`);
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => select(option)}
            style={[styles.toggle, selected && styles.toggleSelected]}
          >
            <Text style={[styles.toggleText, selected && styles.toggleTextSelected]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream, gap: 16 },
  brand: { gap: 2, marginTop: 8 },
  brandName: { fontSize: 34, fontWeight: '700', color: theme.primary },
  brandTagline: { fontSize: 16, color: theme.muted },
  primary: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryPressed: { backgroundColor: theme.deep },
  primaryText: { color: theme.onPrimary, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  secondary: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.primary,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  secondaryPressed: { backgroundColor: theme.cream },
  secondaryText: { color: theme.primary, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  disabled: { opacity: 0.5 },
  errorBanner: {
    backgroundColor: '#FDECEA',
    borderColor: theme.danger,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  errorText: { color: theme.danger, fontSize: 15 },
  infoBanner: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  infoText: { color: theme.ink, fontSize: 15, lineHeight: 21 },
  toggleRow: { flexDirection: 'row', gap: 8 },
  toggle: {
    minHeight: TOUCH_TARGET,
    minWidth: 88,
    flexShrink: 1,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  toggleSelected: { borderColor: theme.primary, backgroundColor: theme.primary },
  toggleText: {
    color: theme.ink,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  toggleTextSelected: { color: theme.onPrimary },
});
