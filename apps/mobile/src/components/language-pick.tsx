import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { theme } from '../lib/theme';
import { BrandHeader, PrimaryButton, Screen, SecondaryButton, TrustStrip } from './ui';

/**
 * First-run language pick (2026-12-23 sheet): logo + name/tagline,
 * dark-green hero card, Nepali as the primary CTA and English as
 * the outline option, then the trust lines. Shown once after the
 * config gate passes and before login, until a language is chosen
 * (persisted where storage exists; see lib/i18n.ts). Both options
 * are labelled in their own language. There is no bundled produce
 * photo in the app, so the hero is the brand panel rather than an
 * invented/stock image.
 */
export function LanguagePickScreen() {
  const { setLocale, t } = useApp();
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <BrandHeader centered />
        <View style={styles.hero}>
          <View style={styles.heroBadge}>
            <Text style={styles.heroBadgeText}>{t('web.home.heroBadge')}</Text>
          </View>
          <Text style={styles.heroTitle} accessibilityRole="header">
            {t('web.home.heroHeadline')}
          </Text>
          <Text style={styles.heroBody}>{t('web.home.heroBody')}</Text>
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {t('mobile.chooseLanguage')}
        </Text>
        <PrimaryButton label={t('web.languageNames.ne')} onPress={() => setLocale('ne')} />
        <SecondaryButton label={t('web.languageNames.en')} onPress={() => setLocale('en')} />
        <TrustStrip compact />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, justifyContent: 'center', gap: 16, paddingVertical: 12 },
  hero: {
    backgroundColor: theme.primary,
    borderRadius: 20,
    padding: 20,
    gap: 10,
    alignItems: 'flex-start',
  },
  heroBadge: {
    backgroundColor: theme.orangeSoft,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  heroBadgeText: { color: theme.orangeText, fontSize: 13, fontWeight: '800' },
  heroTitle: { fontSize: 24, lineHeight: 31, fontWeight: '800', color: theme.onPrimary },
  heroBody: { fontSize: 15, lineHeight: 22, color: theme.onPrimary },
  title: { fontSize: 20, fontWeight: '700', color: theme.ink, textAlign: 'center' },
});
