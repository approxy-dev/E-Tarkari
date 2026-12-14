import { StyleSheet, Text, View } from 'react-native';
import { useApp } from '../lib/app-provider';
import { theme } from '../lib/theme';
import { BrandHeader, LanguageToggle, Screen, SecondaryButton } from './ui';

/**
 * Honest home shell for a role group (T10.01): who is signed in,
 * what arrives next (customer discovery T10.03 / rider onboarding
 * T10.06), language toggle and logout. Replaced screen by screen
 * in T10.03–T10.08; nothing here pretends a feature exists.
 */
export function HomeShell({ role }: { role: 'customer' | 'rider' }) {
  const { t, user, signOut } = useApp();
  return (
    <Screen>
      <BrandHeader />
      <View style={styles.body}>
        <Text style={styles.title} accessibilityRole="header">
          {role === 'customer' ? t('mobile.customerHomeTitle') : t('mobile.riderHomeTitle')}
        </Text>
        <Text style={styles.message}>
          {role === 'customer' ? t('mobile.customerHomeBody') : t('mobile.riderHomeBody')}
        </Text>
        {user !== null ? (
          <Text style={styles.message}>{t('mobile.signedInAs', { name: user.fullName })}</Text>
        ) : null}
      </View>
      <LanguageToggle />
      <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center', gap: 14 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  message: { fontSize: 17, lineHeight: 25, color: theme.muted },
});
