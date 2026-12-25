import { StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { theme } from '../lib/theme';
import { BrandHeader, PrimaryButton, Screen, SecondaryButton } from './ui';

/**
 * First-run language pick (T10.01, shared inventory): shown once
 * after the config gate passes and before login, until a language
 * is chosen (persisted where storage exists; see lib/i18n.ts).
 * Both options are labelled in their own language.
 */
export function LanguagePickScreen() {
  const { setLocale, t } = useApp();
  return (
    <Screen>
      <BrandHeader />
      <View style={styles.body}>
        <Text style={styles.title} accessibilityRole="header">
          {t('mobile.chooseLanguage')}
        </Text>
        <PrimaryButton label={t('web.languageNames.ne')} onPress={() => setLocale('ne')} />
        <SecondaryButton label={t('web.languageNames.en')} onPress={() => setLocale('en')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'flex-start', gap: 16, paddingTop: 32 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
});
