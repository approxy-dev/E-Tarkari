import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/app-provider';
import { useConnectivity } from '../lib/connectivity-provider';
import { useCustomer } from '../lib/customer-provider';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';

/**
 * Offline banner (T10.09), mounted above the customer and rider
 * stacks. It announces itself to assistive tech, offers a retry
 * probe, and never blocks the screen — cached browsing continues
 * underneath it. Suspect (one failed request) shows nothing:
 * hysteresis lives in the connectivity machine, not here.
 *
 * Colours: ink text on cream with a danger rule — the danger red
 * is an accent, never body text on a tinted ground.
 */
export function OfflineBanner() {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { offline, probe } = useConnectivity();
  const [probing, setProbing] = useState(false);

  if (!offline) return null;

  const retry = async () => {
    if (probing) return;
    setProbing(true);
    try {
      await probe();
    } finally {
      setProbing(false);
    }
  };

  return (
    <View style={[styles.banner, { paddingTop: insets.top + 10 }]} accessibilityLiveRegion="polite">
      <View style={styles.textBlock}>
        <Text style={styles.title} accessibilityRole="alert">
          {t('common.offline')}
        </Text>
        <Text style={styles.body}>{t('mobile.offlineBody')}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.retry')}
        accessibilityState={{ busy: probing, disabled: probing }}
        disabled={probing}
        onPress={() => void retry()}
        style={({ pressed }) => [styles.retry, pressed && styles.retryPressed]}
      >
        <Text style={styles.retryText}>{t('common.retry')}</Text>
      </Pressable>
    </View>
  );
}

/**
 * "Showing saved data" note for stale-while-revalidate surfaces:
 * rendered when a screen is displaying the read cache because the
 * refresh has not landed (or failed offline).
 */
export function SavedDataNote({ savedAtMs }: { savedAtMs?: number } = {}) {
  const { t, locale } = useApp();
  const { offline } = useConnectivity();
  const label =
    savedAtMs === undefined
      ? offline
        ? t('mobile.savedDataOffline')
        : t('mobile.savedData')
      : t('mobile.savedDataAt', {
          time: new Date(savedAtMs).toLocaleString(locale === 'ne' ? 'ne-NP' : 'en-GB', {
            day: 'numeric',
            month: 'short',
            hour: 'numeric',
            minute: '2-digit',
          }),
        });
  return (
    <Text style={styles.savedNote} accessibilityLiveRegion="polite">
      {label}
    </Text>
  );
}

/**
 * Saved-checkout banner (T10.09): when a queue-and-confirm draft
 * exists and the link is back, point the customer at checkout to
 * review and confirm. Nothing places from here — the confirm tap
 * lives on the checkout screen beside the fresh total.
 */
export function CheckoutDraftBanner() {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const { offline } = useConnectivity();
  const { checkoutDraft } = useCustomer();
  const router = useRouter();
  if (checkoutDraft === null || offline) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('mobile.checkoutDraftReady')}
      onPress={() => router.push(`/(customer)/checkout?storeId=${checkoutDraft.storeId}` as Href)}
      style={({ pressed }) => [
        styles.draftBanner,
        { paddingTop: insets.top + 10 },
        pressed && styles.retryPressed,
      ]}
    >
      <Text style={styles.draftText}>{t('mobile.checkoutDraftReady')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Stitch offline: pale-harvest saved-data card, retry pill right.
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: theme.offlineWash,
    borderWidth: 1,
    borderColor: theme.offlineBorder,
    borderRadius: 16,
    ...cardShadow,
  },
  textBlock: { flex: 1, gap: 2 },
  title: { fontSize: 16, fontWeight: '700', color: theme.ink },
  body: { fontSize: 14, lineHeight: 19, color: theme.muted },
  retry: {
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: theme.offlineBorder,
    backgroundColor: theme.card,
  },
  retryPressed: { backgroundColor: theme.cream },
  retryText: { fontSize: 15, fontWeight: '600', color: theme.primary },
  savedNote: { fontSize: 13, lineHeight: 18, color: theme.muted },
  draftBanner: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: theme.card,
    borderBottomWidth: 3,
    borderBottomColor: theme.primary,
  },
  draftText: { fontSize: 15, fontWeight: '600', color: theme.primary },
});
