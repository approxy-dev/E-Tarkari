import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { translatorFor, type Locale } from '../lib/i18n';
import { cardShadow, stitch, theme } from '../lib/theme';
import { CheckIcon } from './icons';
import { BrandLogo, PrimaryButton, Screen } from './ui';

/**
 * First-run language pick, Stitch customer-language: transparent
 * logo, wordmark + tagline, bilingual heading, two large selectable
 * cards (नेपाली preselected with a green check, English with a
 * radio ring) and one bilingual Continue at the bottom. Bilingual
 * lines compose the two shared dictionaries directly — this screen
 * is shown before a language exists. Choosing persists via
 * setLocale exactly as before; only the presentation changed.
 */
export function LanguagePickScreen() {
  const { setLocale } = useApp();
  const [selected, setSelected] = useState<Locale>('ne');
  const en = translatorFor('en');
  const ne = translatorFor('ne');
  const options: { locale: Locale; primary: string; secondary: string }[] = [
    { locale: 'ne', primary: ne('web.languageNames.ne'), secondary: en('web.languageNames.ne') },
    { locale: 'en', primary: en('web.languageNames.en'), secondary: ne('web.languageNames.en') },
  ];
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.brand}>
          <BrandLogo size={96} />
          <Text style={styles.brandName} accessibilityRole="header">
            {en('common.appName')}
          </Text>
          <Text style={styles.tagline}>{en('mobile.tagline')}</Text>
        </View>
        <View style={styles.heading}>
          <Text style={styles.title} accessibilityRole="header">
            {en('mobile.chooseLanguage')}
          </Text>
          <Text style={styles.titleNe}>{ne('mobile.chooseLanguage')}</Text>
        </View>
        <View style={styles.options}>
          {options.map((option) => {
            const active = selected === option.locale;
            return (
              <Pressable
                key={option.locale}
                accessibilityRole="radio"
                accessibilityLabel={option.primary}
                accessibilityState={{ selected: active, checked: active }}
                onPress={() => setSelected(option.locale)}
                style={({ pressed }) => [
                  styles.option,
                  active && styles.optionSelected,
                  pressed && styles.optionPressed,
                ]}
              >
                <View style={styles.optionBody}>
                  <Text style={styles.optionPrimary}>{option.primary}</Text>
                  {option.secondary !== option.primary ? (
                    <Text style={styles.optionSecondary}>{option.secondary}</Text>
                  ) : null}
                </View>
                {active ? (
                  <View style={styles.check}>
                    <CheckIcon color={theme.primary} size={16} />
                  </View>
                ) : (
                  <View style={styles.radio} />
                )}
              </Pressable>
            );
          })}
        </View>
        <View style={styles.footer}>
          <PrimaryButton
            label={`${en('console.auth.continue')} / ${ne('console.auth.continue')}`}
            onPress={() => setLocale(selected)}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, gap: 28, paddingVertical: 12 },
  brand: { alignItems: 'center', gap: 6, marginTop: 12 },
  brandName: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '800',
    color: theme.primary,
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  tagline: { fontSize: 15, lineHeight: 21, color: theme.muted, textAlign: 'center' },
  heading: { alignItems: 'center', gap: 2, marginTop: 12 },
  title: { fontSize: 26, lineHeight: 34, fontWeight: '800', color: theme.ink, textAlign: 'center' },
  titleNe: { fontSize: 17, lineHeight: 24, color: theme.muted, textAlign: 'center' },
  options: { gap: 14 },
  option: {
    minHeight: 84,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: theme.card,
    borderWidth: 1.5,
    borderColor: theme.hairline,
    borderRadius: stitch.cardRadius,
    paddingHorizontal: 20,
    paddingVertical: 16,
    ...cardShadow,
  },
  optionSelected: { borderColor: theme.primary, borderWidth: 2 },
  optionPressed: { backgroundColor: theme.cream },
  optionBody: { flex: 1, gap: 2 },
  optionPrimary: { fontSize: 24, lineHeight: 32, fontWeight: '800', color: theme.ink },
  optionSecondary: { fontSize: 14.5, lineHeight: 20, color: theme.muted },
  check: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: theme.primary,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radio: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    borderColor: theme.border,
    backgroundColor: theme.card,
  },
  footer: { marginTop: 'auto', paddingTop: 16 },
});
