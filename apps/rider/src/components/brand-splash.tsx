import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { APP_NAME_KEY, APP_TAGLINE_KEY } from '../lib/app-identity';
import { useApp } from '../lib/app-provider';
import { theme } from '../lib/theme';
import { BrandMark } from './ui';

/**
 * In-app splash: the native splash (Boss's orange R mark on
 * Forest Night, app.json expo-splash-screen plugin) hands over
 * to this identical surface while fonts, the config gate and
 * the stored session resolve — no white flash, no generic
 * spinner screen, and the same real asset the headers use.
 */
export function BrandSplash() {
  const { t } = useApp();
  return (
    <View style={styles.screen} accessibilityLiveRegion="polite">
      <BrandMark size={168} />
      <Text style={styles.name} accessibilityRole="header">
        {t(APP_NAME_KEY)}
      </Text>
      <Text style={styles.tagline}>{t(APP_TAGLINE_KEY)}</Text>
      <View style={styles.accentBar} accessibilityElementsHidden />
      <ActivityIndicator size="large" color={theme.orange} style={styles.spinner} />
      <Text style={styles.loading}>{t('common.loading')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.deep,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 8,
  },
  name: { fontSize: 44, fontWeight: '800', color: theme.onPrimary, letterSpacing: -0.4 },
  tagline: { fontSize: 16, lineHeight: 22, color: 'rgba(255,255,255,0.85)', textAlign: 'center' },
  accentBar: { width: 44, height: 4, borderRadius: 2, backgroundColor: theme.orange, marginTop: 10 },
  spinner: { marginTop: 28 },
  loading: { fontSize: 15, color: 'rgba(255,255,255,0.75)' },
});
