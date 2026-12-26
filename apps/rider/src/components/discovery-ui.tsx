import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  View,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { Text } from './text';
import { apiBaseUrl } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { resolveImageUrl } from '../lib/discovery';
import type { RenderedApiError } from '../lib/errors';
import { BADGE_MAX_FONT_SCALE, CHIP_MAX_FONT_SCALE } from '../lib/responsive';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Shared state building blocks for E-Rider: classified
 * loading/empty/error states, remote images with placeholder
 * fallback, badges, chips and notices. (Customer store/product
 * cards live only in the E-Tarkari app after the Phase E split.)
 * Brand palette, ≥48dp targets, a11y labels on every control.
 */

export function LoadingState({ label }: { label?: string }) {
  const { t } = useApp();
  return (
    <View style={styles.stateBox}>
      <ActivityIndicator size="large" color={theme.primary} />
      <Text style={styles.stateText} accessibilityLiveRegion="polite">
        {label ?? t('common.loading')}
      </Text>
    </View>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.stateBox}>
      <Text style={styles.stateTitle} accessibilityRole="header">
        {title}
      </Text>
      {body !== undefined ? <Text style={styles.stateText}>{body}</Text> : null}
      {actionLabel !== undefined && onAction !== undefined ? (
        <SecondaryButton label={actionLabel} onPress={onAction} />
      ) : null}
    </View>
  );
}

/** Error + retry; network failures already read as offline copy. */
export function ErrorState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: RenderedApiError;
  onRetry: () => void;
}) {
  const { t } = useApp();
  // No saved copy and no connection: the friendly empty offline
  // state (saved pages would have rendered instead of this).
  const offlineEmpty = error.kind === 'network';
  return (
    <View style={styles.stateBox}>
      <Text style={styles.stateTitle} accessibilityRole="header">
        {offlineEmpty ? t('mobile.offlineEmptyTitle') : title}
      </Text>
      <Text style={styles.stateText}>
        {offlineEmpty ? t('mobile.offlineEmptyBody') : error.message}
      </Text>
      {error.retryable ? <PrimaryButton label={t('common.retry')} onPress={onRetry} /> : null}
    </View>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {action}
    </View>
  );
}

/**
 * Remote image with honest fallback: no URL or a load failure
 * renders the brand placeholder (initial letter), never a broken
 * box. Decorative by default; pass `label` when it carries meaning.
 */
export function RemoteImage({
  url,
  label,
  fallbackText,
  style,
}: {
  url: string | null;
  label?: string;
  fallbackText: string;
  style?: StyleProp<ImageStyle>;
}) {
  // Keyed by URL: a failure belongs to the image that failed, so a
  // new URL (recycled card, updated photo) gets a fresh attempt
  // instead of inheriting the placeholder forever.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const resolved = resolveImageUrl(url, apiBaseUrl());
  const failed = resolved !== null && failedUrl === resolved;
  if (resolved === null || failed) {
    return (
      <View
        style={[styles.imageFallback, style]}
        accessibilityLabel={label}
        accessibilityRole={label === undefined ? undefined : 'image'}
      >
        <Text style={styles.imageFallbackText}>{fallbackText.slice(0, 1).toUpperCase()}</Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: resolved }}
      style={[styles.image, style]}
      accessibilityLabel={label}
      accessibilityRole={label === undefined ? undefined : 'image'}
      onError={() => setFailedUrl(resolved)}
      resizeMode="cover"
    />
  );
}

export function Badge({ label, tone }: { label: string; tone: 'green' | 'orange' | 'muted' }) {
  return (
    <View
      style={[
        styles.badge,
        tone === 'green' && styles.badgeGreen,
        tone === 'orange' && styles.badgeOrange,
        tone === 'muted' && styles.badgeMuted,
      ]}
    >
      <Text
        maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE}
        style={[
          styles.badgeText,
          tone === 'orange' && styles.badgeTextOrange,
          tone === 'muted' && styles.badgeTextMuted,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected && styles.chipSelected]}
    >
      <Text
        maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
        style={[styles.chipText, selected && styles.chipTextSelected]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Notice({ notice }: { notice: { message: string; isError: boolean } | null }) {
  if (notice === null) return null;
  return notice.isError ? (
    <ErrorBanner message={notice.message} />
  ) : (
    <InfoBanner message={notice.message} />
  );
}

const styles = StyleSheet.create({
  stateBox: { alignItems: 'center', gap: 12, paddingVertical: 32, paddingHorizontal: 16 },
  stateTitle: { fontSize: 19, fontWeight: '700', color: theme.ink, textAlign: 'center' },
  stateText: { fontSize: 16, lineHeight: 23, color: theme.muted, textAlign: 'center' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionTitle: { flex: 1, fontSize: 19, fontWeight: '800', color: theme.ink },
  image: { backgroundColor: theme.border },
  imageFallback: {
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageFallbackText: { color: theme.onPrimary, fontSize: 24, fontWeight: '700' },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeGreen: { backgroundColor: '#E2F3E6' },
  badgeOrange: { backgroundColor: theme.orangeSoft },
  badgeMuted: { backgroundColor: '#EFEAE0' },
  badgeText: { color: theme.freshText, fontSize: 13, fontWeight: '700' },
  badgeTextOrange: { color: theme.orangeText },
  badgeTextMuted: { color: theme.muted },
  chip: {
    minHeight: 44,
    flexShrink: 1,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: '#D8D2C4',
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  chipSelected: { borderColor: theme.primary, backgroundColor: theme.primary },
  chipText: { color: theme.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  chipTextSelected: { color: theme.onPrimary },
  searchInput: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    paddingHorizontal: 16,
    fontSize: 16,
    color: theme.ink,
  },
  heart: {
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  heartActive: { borderColor: theme.danger },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 10,
    ...cardShadow,
  },
  cardPressed: { backgroundColor: theme.cream },
  cardRow: { flexDirection: 'row' },
  cardBody: { flex: 1, gap: 4 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 15, lineHeight: 21, color: theme.muted },
  storeLogo: { width: 64, height: 64, borderRadius: 12 },
  productMain: { flexDirection: 'row', gap: 12 },
  productImage: { width: 88, height: 88, borderRadius: 12 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  price: { fontSize: 17, fontWeight: '700', color: theme.primary },
  stockIn: { fontSize: 15, fontWeight: '600', color: theme.primary },
  stockOut: { fontSize: 15, fontWeight: '600', color: theme.danger },
  variantRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
