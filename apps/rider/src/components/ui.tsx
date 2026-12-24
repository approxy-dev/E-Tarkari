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
import brandIcon from '../../assets/icon.png';
import brandMark from '../../assets/rider-mark.png';
import { useApp } from '../lib/app-provider';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../lib/theme';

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

/**
 * Boss's E-Rider mark (assets/rider-mark.png, extracted from his
 * transparent logo) on the Forest Night tile from the identity
 * guide — the app-icon treatment. `tile={false}` renders the bare
 * orange mark for dark headers.
 */
export function BrandMark({ size = 96, tile = true }: { size?: number; tile?: boolean }) {
  const { t } = useApp();
  if (!tile) {
    return (
      <Image
        source={brandMark}
        accessibilityRole="image"
        accessibilityLabel={t(APP_NAME_KEY)}
        resizeMode="contain"
        style={{ width: size, height: size * 0.93 }}
      />
    );
  }
  return (
    <Image
      source={brandIcon}
      accessibilityRole="image"
      accessibilityLabel={t(APP_NAME_KEY)}
      resizeMode="cover"
      style={{ width: size, height: size, borderRadius: size * 0.24 }}
    />
  );
}

export function BrandHeader() {
  const { t } = useApp();
  return (
    <View style={styles.brand}>
      <BrandMark size={96} />
      <Text style={styles.brandName} accessibilityRole="header">
        {t(APP_NAME_KEY)}
      </Text>
      <Text style={styles.brandTagline}>{t(APP_TAGLINE_KEY)}</Text>
    </View>
  );
}

export type RiderAvailability = 'online' | 'offline' | 'busy';

/** Sheet ONLINE pill: lime dot + label on Forest Night. */
export function OnlinePill({ status }: { status: RiderAvailability }) {
  const { t } = useApp();
  const on = status !== 'offline';
  return (
    <View style={[styles.onlinePill, on && styles.onlinePillOn]}>
      <View style={[styles.onlineDot, on && styles.onlineDotOn]} accessibilityElementsHidden />
      <Text style={[styles.onlinePillText, on && styles.onlinePillTextOn]} numberOfLines={1}>
        {status === 'busy'
          ? t('mobile.riderBusyDelivery')
          : status === 'online'
            ? t('mobile.riderOnlineShort')
            : t('mobile.riderOfflineShort')}
      </Text>
    </View>
  );
}

/**
 * Full-bleed Forest Night screen header from the design sheets
 * (Packages/Earnings/Account): title + subtitle left, ONLINE pill
 * and the Boss mark tile right. Rendered inside the padded scroll
 * body; negative margins bleed it to the screen edges on phones.
 */
export function RiderScreenHeader({
  title,
  subtitle,
  status,
  right,
}: {
  title: string;
  subtitle?: string;
  status?: RiderAvailability;
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screenHeader, { paddingTop: Math.max(16, insets.top + 10) }]}>
      <View style={styles.screenHeaderBody}>
        <Text style={styles.screenHeaderTitle} accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        {subtitle !== undefined && subtitle !== '' ? (
          <Text style={styles.screenHeaderSubtitle} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (status !== undefined ? <OnlinePill status={status} /> : null)}
      <BrandMark size={40} />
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

/**
 * Signal Marigold CTA (design sheets: register Continue, deposit
 * submit, package accept). Text is ink, never white.
 */
export function AccentButton({ label, onPress, disabled, busy }: ButtonProps) {
  const inactive = disabled === true || busy === true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: busy === true }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.accent,
        inactive && styles.disabled,
        pressed && !inactive && styles.accentPressed,
      ]}
    >
      {busy === true ? (
        <ActivityIndicator color={theme.ink} />
      ) : (
        <Text style={styles.accentText}>{label}</Text>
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
  brand: { gap: 6, marginTop: 20, alignItems: 'center' },
  brandName: {
    fontSize: 38,
    fontWeight: '800',
    color: theme.deep,
    textAlign: 'center',
    marginTop: 10,
  },
  brandTagline: { fontSize: 16, color: theme.muted, textAlign: 'center' },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  onlinePillOn: { borderColor: theme.fresh, backgroundColor: 'rgba(34,197,94,0.16)' },
  onlineDot: { width: 8, height: 8, borderRadius: 999, backgroundColor: theme.muted },
  onlineDotOn: { backgroundColor: theme.fresh },
  onlinePillText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.onPrimary,
  },
  onlinePillTextOn: { color: theme.fresh },
  screenHeader: {
    marginHorizontal: -16,
    marginTop: -16,
    backgroundColor: theme.deep,
    paddingHorizontal: 20,
    paddingBottom: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  screenHeaderBody: { flex: 1, gap: 3 },
  screenHeaderTitle: { fontSize: 20, fontWeight: '800', color: theme.onPrimary },
  screenHeaderSubtitle: { fontSize: 14, lineHeight: 19, color: 'rgba(255,255,255,0.72)' },
  primary: {
    minHeight: 56,
    borderRadius: 14,
    backgroundColor: theme.deep,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryPressed: { opacity: 0.88 },
  primaryText: { color: theme.onPrimary, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  accent: {
    minHeight: 56,
    borderRadius: 14,
    backgroundColor: theme.orange,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  accentPressed: { opacity: 0.88 },
  accentText: { color: theme.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  secondary: {
    minHeight: TOUCH_TARGET,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#C9D2C9',
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  secondaryPressed: { backgroundColor: theme.cream },
  secondaryText: { color: theme.ink, fontSize: 16, fontWeight: '700', textAlign: 'center' },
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
  toggleSelected: { borderColor: theme.deep, backgroundColor: theme.deep },
  toggleText: {
    color: theme.ink,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  toggleTextSelected: { color: theme.onPrimary },
});
