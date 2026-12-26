import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { Text } from './text';
import type { ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { APP_NAME_KEY, APP_TAGLINE_KEY } from '../lib/app-identity';
import { useApp } from '../lib/app-provider';
import { cardShadow, CONTENT_MAX_WIDTH, stitch, theme, TOUCH_TARGET } from '../lib/theme';
import { CheckIcon } from './icons';
import brandLogo from '../../assets/logo-mark.png';

/**
 * Shared building blocks (T10.01): brand surfaces, ≥48dp touch
 * targets, accessibility labels/roles on every control, brand
 * fonts via components/text (Baloo 2 + Mukta, Devanagari-safe).
 */

export function Screen({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  // Headerless screens (login, gate, language pick, unsupported):
  // respect notch/home-indicator insets, and centre the content
  // column on tablets by growing the side padding past the cap.
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const sidePadding = Math.max(20, (width - CONTENT_MAX_WIDTH) / 2, insets.left, insets.right);
  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: Math.max(20, insets.top + 12),
          paddingBottom: Math.max(20, insets.bottom + 12),
          paddingHorizontal: sidePadding,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** Boss-provided pin+leaf+"e" logo (assets/logo-mark.png, generated
 * from his original file — see docs/brand-assets.md; never redrawn). */
export function BrandLogo({ size = 56, tile = false }: { size?: number; tile?: boolean }) {
  const { t } = useApp();
  const image = (
    <Image
      source={brandLogo}
      accessibilityRole="image"
      accessibilityLabel={t(APP_NAME_KEY)}
      resizeMode="contain"
      style={{ width: size, height: size }}
    />
  );
  if (!tile) return image;
  // Provided logo's white "e" swirl is transparent; tested on dark
  // green it disappears and the pin blends in, so dark headers use a
  // white rounded-rectangle tile (Boss decision 2026-12-26). Splash
  // and light surfaces use no backing at all.
  const tileSize = size * 1.18;
  return (
    <View
      style={{
        backgroundColor: '#FFFFFF',
        borderRadius: Math.max(6, size * 0.22),
        width: tileSize,
        height: tileSize,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {image}
    </View>
  );
}

export function BrandHeader({ centered = false }: { centered?: boolean } = {}) {
  const { t } = useApp();
  return (
    <View style={[styles.brand, centered && styles.brandCentered]}>
      <BrandLogo size={centered ? 104 : 64} />
      <View style={[styles.brandText, centered && styles.brandTextCentered]}>
        <Text
          style={[styles.brandName, centered && styles.brandTaglineCentered]}
          accessibilityRole="header"
        >
          {t(APP_NAME_KEY)}
        </Text>
        <Text style={[styles.brandTagline, centered && styles.brandTaglineCentered]}>
          {t(APP_TAGLINE_KEY)}
        </Text>
      </View>
    </View>
  );
}

/**
 * Trust strip from the 2026-12-23 sheets: same-day windows,
 * freshness/replacement promise and COD. Every line is an existing
 * shared string; no fee, ETA or count is invented here.
 */
export function TrustStrip({ compact = false }: { compact?: boolean } = {}) {
  const { t } = useApp();
  const lines = [t('web.home.trustSameDay'), t('web.home.trustFresh'), t('web.home.trustCod')];
  return (
    <View style={[styles.trustStrip, compact && styles.trustStripCompact]}>
      {lines.map((line) => (
        <View key={line} style={styles.trustRow}>
          <View style={styles.trustCheck}>
            <CheckIcon color={theme.onPrimary} size={13} />
          </View>
          <Text style={styles.trustText}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

/** Green-wash replacement guarantee callout (cart / product / checkout). */
export function ReplacementCallout() {
  const { t } = useApp();
  return (
    <View style={styles.replacement} accessibilityRole="text">
      <View style={styles.trustCheck}>
        <CheckIcon color={theme.onPrimary} size={13} />
      </View>
      <View style={styles.replacementBody}>
        <Text style={styles.replacementTitle}>{t('web.home.trustFresh')}</Text>
        <Text style={styles.replacementText}>{t('web.product.freshnessPromise')}</Text>
      </View>
    </View>
  );
}

/**
 * Sticky bottom action bar (cart / product / checkout sheets):
 * white surface, hairline top border, safe-area aware. The caller
 * supplies the CTA (with its real total) as children.
 */
export function StickyActionBar({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const sidePadding = Math.max(16, (width - CONTENT_MAX_WIDTH) / 2, insets.left, insets.right);
  return (
    <View
      style={[
        styles.stickyBar,
        { paddingHorizontal: sidePadding, paddingBottom: Math.max(12, insets.bottom + 8) },
      ]}
    >
      {children}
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
  screen: { flex: 1, backgroundColor: theme.page, gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 8, flexWrap: 'wrap' },
  brandCentered: { flexDirection: 'column', alignItems: 'center', gap: 10 },
  brandText: { flex: 1, minWidth: 180, gap: 2 },
  brandTextCentered: { flex: 0, alignItems: 'center' },
  brandName: { fontSize: 32, fontWeight: '800', color: theme.primary, letterSpacing: -0.4 },
  brandTagline: { fontSize: 15, lineHeight: 21, color: theme.muted },
  brandTaglineCentered: { textAlign: 'center' },
  trustStrip: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: stitch.cardRadius,
    padding: 16,
    gap: 10,
    ...cardShadow,
  },
  trustStripCompact: { padding: 14, gap: 8 },
  trustRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  trustCheck: {
    width: 22,
    height: 22,
    borderRadius: 13,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  trustText: { flex: 1, fontSize: 14.5, lineHeight: 20, fontWeight: '600', color: theme.ink },
  replacement: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: '#EAF4E4',
    borderWidth: 1,
    borderColor: '#D8E8CE',
    borderRadius: 16,
    padding: 14,
  },
  replacementBody: { flex: 1, gap: 2 },
  replacementTitle: { fontSize: 15, fontWeight: '800', color: theme.ink },
  replacementText: { fontSize: 14, lineHeight: 20, color: theme.ink },
  stickyBar: {
    backgroundColor: theme.card,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingTop: 12,
    gap: 8,
  },
  primary: {
    minHeight: 56,
    borderRadius: stitch.controlRadius,
    backgroundColor: theme.primary,
    ...cardShadow,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryPressed: { backgroundColor: theme.deep },
  primaryText: { color: theme.onPrimary, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  secondary: {
    minHeight: 56,
    borderRadius: stitch.controlRadius,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  secondaryPressed: { backgroundColor: theme.cream },
  secondaryText: { color: theme.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.5 },
  errorBanner: {
    backgroundColor: '#FDECEA',
    borderColor: theme.danger,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
  },
  errorText: { color: theme.danger, fontSize: 15 },
  infoBanner: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 16,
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
