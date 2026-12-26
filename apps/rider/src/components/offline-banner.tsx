import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/app-provider';
import { useConnectivity } from '../lib/connectivity-provider';
import { cardShadow, theme } from '../lib/theme';

/**
 * Offline banner, mounted above the rider stack. It announces itself to assistive tech, offers a retry
 * probe, and never blocks the screen — cached browsing continues
 * underneath it. Suspect (one failed request) shows nothing:
 * hysteresis lives in the connectivity machine, not here.
 *
 * Colours: Stitch peach saved-data card, ink text, brown-orange
 * full-width retry; never blocks the cached screen underneath.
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
    <View
      style={[styles.banner, { marginTop: insets.top + 12 }]}
      accessibilityLiveRegion="polite"
    >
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

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: 16,
    marginBottom: 4,
    gap: 12,
    padding: 16,
    backgroundColor: theme.peach,
    borderWidth: 1,
    borderColor: '#F3D3B3',
    borderRadius: 16,
    ...cardShadow,
  },
  textBlock: { flex: 1, gap: 2 },
  title: { fontSize: 17, fontWeight: '800', color: theme.ink },
  body: { fontSize: 14, lineHeight: 19, color: theme.muted },
  retry: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: theme.cta,
  },
  retryPressed: { opacity: 0.88 },
  retryText: { fontSize: 16, fontWeight: '700', color: theme.onPrimary },
  savedNote: {
    alignSelf: 'flex-start',
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: theme.orangeText,
    backgroundColor: theme.peach,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
});
