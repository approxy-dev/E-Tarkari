import { StyleSheet, View } from 'react-native';
import { Text } from './text';
import { APP_NAME_KEY, APP_TAGLINE_KEY } from '../lib/app-identity';
import { useApp } from '../lib/app-provider';
import { translatorFor } from '../lib/i18n';
import { theme } from '../lib/theme';
import { BrandLogo } from './ui';

/**
 * In-app splash, Stitch customer-splash: Boss's pin+leaf+e mark
 * floating transparent on cream (no tile, no rectangle), wordmark,
 * tagline in both languages, three green loading dots. Hands over
 * from the native splash while fonts, the config gate and the
 * stored session resolve — the session is always saved, so this
 * is the only gate a returning customer sees.
 */
export function BrandSplash() {
  const { t } = useApp();
  return (
    <View style={styles.screen} accessibilityLiveRegion="polite">
      <View style={styles.brand}>
        <BrandLogo size={168} />
        <Text style={styles.name} accessibilityRole="header">
          {t(APP_NAME_KEY)}
        </Text>
        <Text style={styles.tagline}>{translatorFor('en')(APP_TAGLINE_KEY)}</Text>
        <Text style={styles.taglineNe}>{translatorFor('ne')(APP_TAGLINE_KEY)}</Text>
      </View>
      <View
        style={styles.dots}
        accessibilityRole="progressbar"
        accessibilityLabel={t('common.loading')}
      >
        <View style={[styles.dot, styles.dotDim]} />
        <View style={styles.dot} />
        <View style={[styles.dot, styles.dotDim]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.cream,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
  brand: { alignItems: 'center', gap: 10, marginTop: 'auto' },
  name: { fontSize: 40, fontWeight: '800', color: theme.primary, letterSpacing: -0.4 },
  tagline: { fontSize: 16, lineHeight: 23, color: theme.muted, textAlign: 'center' },
  taglineNe: {
    fontSize: 15,
    lineHeight: 22,
    color: theme.muted,
    textAlign: 'center',
    marginTop: -6,
  },
  dots: { flexDirection: 'row', gap: 10, marginTop: 'auto', paddingTop: 64 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: theme.fresh },
  dotDim: { opacity: 0.45 },
});
