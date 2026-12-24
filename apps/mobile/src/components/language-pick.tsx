import { Image, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { translatorFor } from '../lib/i18n';
import { theme } from '../lib/theme';
import { CheckIcon } from './icons';
import { BrandLogo, PrimaryButton, Screen, SecondaryButton } from './ui';
import producePhoto from '../../assets/produce-language.jpg';

/**
 * First-run language pick, exact to Boss's 2026-12-23 sheet
 * ("First Page Language selection"): logo mark, bilingual
 * ई-तरकारी • E-Tarkari name and tagline, the sheet's produce
 * photo, bilingual "choose language" heading, नेपाली as the deep
 * primary CTA and English as the outline option, then the
 * bilingual fresh-produce line and the same-day check line.
 * Bilingual lines compose the two shared dictionaries directly —
 * this screen is shown before a language exists. Shown once after
 * the config gate passes and before login, until a language is
 * chosen (persisted where storage exists; see lib/i18n.ts).
 */
export function LanguagePickScreen() {
  const { setLocale } = useApp();
  const { width } = useWindowDimensions();
  const photoHeight = Math.min(width - 40, 600) / 1.33;
  const en = translatorFor('en');
  const ne = translatorFor('ne');
  const brandLine = `${ne('common.appName')} • ${en('common.appName')}`;
  const taglineLine = `${ne('mobile.tagline')} • ${en('mobile.tagline')}`;
  const chooseLine = `${ne('mobile.chooseLanguage')} • ${en('mobile.chooseLanguage')}`;
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.brand}>
          <BrandLogo size={108} />
          <Text style={styles.brandName} accessibilityRole="header">
            {brandLine}
          </Text>
          <Text style={styles.tagline}>{taglineLine}</Text>
        </View>
        <Image
          source={producePhoto}
          accessibilityRole="image"
          accessibilityLabel={en('web.home.heroBody')}
          resizeMode="cover"
          style={[styles.photo, { height: photoHeight }]}
        />
        <Text style={styles.title} accessibilityRole="header">
          {chooseLine}
        </Text>
        <View style={styles.actions}>
          <PrimaryButton label={ne('web.languageNames.ne')} onPress={() => setLocale('ne')} />
          <SecondaryButton label={en('web.languageNames.en')} onPress={() => setLocale('en')} />
        </View>
        <View style={styles.trust}>
          <Text style={styles.trustNe}>{ne('web.home.heroBody')}</Text>
          <Text style={styles.trustEn}>{en('web.home.heroBody')}</Text>
          <View style={styles.sameDayRow}>
            <CheckIcon color={theme.freshText} size={18} />
            <Text style={styles.sameDay}>{en('web.home.trustSameDay')}</Text>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, justifyContent: 'center', gap: 16, paddingVertical: 8 },
  brand: { alignItems: 'center', gap: 4 },
  brandName: {
    fontSize: 30,
    lineHeight: 38,
    fontWeight: '800',
    color: theme.deep,
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  tagline: { fontSize: 14.5, lineHeight: 21, color: theme.muted, textAlign: 'center' },
  photo: { width: '100%', borderRadius: 16 },
  title: { fontSize: 18, fontWeight: '800', color: theme.ink, textAlign: 'center' },
  actions: { gap: 12 },
  trust: { alignItems: 'center', gap: 3 },
  trustNe: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '700',
    color: theme.ink,
    textAlign: 'center',
  },
  trustEn: { fontSize: 13.5, lineHeight: 20, color: theme.muted, textAlign: 'center' },
  sameDayRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  sameDay: { fontSize: 14, color: theme.muted },
});
