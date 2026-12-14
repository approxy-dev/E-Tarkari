import { StyleSheet, Text, View } from 'react-native';
import { BrandHeader, LanguageToggle, Screen, SecondaryButton } from '../src/components/ui';
import { useApp } from '../src/lib/app-provider';
import { theme } from '../src/lib/theme';

/**
 * A staff account (admin/store roles) holding a mobile session:
 * this app is customer+rider only (ROADMAP §12), so say so and
 * offer logout instead of guessing a home.
 */
export default function UnsupportedRoleScreen() {
  const { t, signOut } = useApp();
  return (
    <Screen>
      <BrandHeader />
      <View style={styles.body}>
        <Text style={styles.message}>{t('mobile.unsupportedRole')}</Text>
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
