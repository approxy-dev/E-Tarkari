import { StyleSheet, View } from 'react-native';
import { Text } from '../src/components/text';
import { BrandHeader, LanguageToggle, Screen, SecondaryButton } from '../src/components/ui';
import { useApp } from '../src/lib/app-provider';
import { theme } from '../src/lib/theme';

/**
 * A session for the wrong role (the other app's users, or staff):
 * this binary serves one role only (Phase E split), so say which
 * app to use and offer logout instead of guessing a home.
 */
export default function UnsupportedRoleScreen() {
  const { t, signOut } = useApp();
  return (
    <Screen>
      <BrandHeader />
      <View style={styles.body}>
        <Text style={styles.message}>{t('mobile.wrongAppCustomer')}</Text>
      </View>
      <LanguageToggle />
      <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center' },
  message: { fontSize: 17, lineHeight: 25, color: theme.muted },
});
