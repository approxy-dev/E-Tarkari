import { useRouter, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useApp } from '../lib/app-provider';
import { CONTENT_MAX_WIDTH, theme } from '../lib/theme';
import { Text } from './text';
import { CustomerHeader } from './customer-header';
import { LanguageToggle, PrimaryButton, SecondaryButton } from './ui';

/**
 * Guest gate for account-bound screens (orders, account,
 * favorites, checkout): browsing and the guest cart stay open
 * without an account, so this prompt only appears where the
 * account itself is the content. Login/register return here via
 * the root guard once signed in; "browse as guest" goes home.
 */
export function GuestPrompt() {
  const { t } = useApp();
  const router = useRouter();
  return (
    <View style={styles.screen}>
      <CustomerHeader bleed={0} />
      <View style={styles.center}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">
            {t('mobile.guestTitle')}
          </Text>
          <Text style={styles.body}>{t('mobile.guestBody')}</Text>
          <PrimaryButton
            label={t('web.nav.login')}
            onPress={() => router.push('/(auth)/login' as Href)}
          />
          <SecondaryButton
            label={t('web.auth.registerTitle')}
            onPress={() => router.push('/(auth)/register' as Href)}
          />
          <LanguageToggle />
          <SecondaryButton
            label={t('mobile.browseAsGuest')}
            onPress={() => router.replace('/(customer)' as Href)}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.page },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 18,
    padding: 20,
    gap: 14,
  },
  title: { fontSize: 22, fontWeight: '800', color: theme.ink },
  body: { fontSize: 15, lineHeight: 22, color: theme.muted },
});
