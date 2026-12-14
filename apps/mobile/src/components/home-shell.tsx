import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { appVersion } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { theme } from '../lib/theme';
import { BrandHeader, InfoBanner, LanguageToggle, Screen, SecondaryButton } from './ui';

/**
 * Honest home shell for a role group (T10.01), with the profile
 * basics that make auth operable end-to-end (T10.02): who is signed
 * in (name, masked phone as the API returns it, role), the
 * notifications state with its deferred-ask explainer, language
 * toggle and logout. Discovery/onboarding replace the body in
 * T10.03/T10.06; nothing here pretends a feature exists.
 */
export function HomeShell({ role }: { role: 'customer' | 'rider' }) {
  const {
    t,
    user,
    signOut,
    existingAccountNotice,
    clearExistingAccountNotice,
    pushPromptState,
    requestPushPermission,
  } = useApp();
  const [pushBusy, setPushBusy] = useState(false);

  const roleLabel = t(role === 'customer' ? 'mobile.roleCustomerShort' : 'mobile.roleRiderShort');

  const notificationsStatus =
    pushPromptState === 'granted'
      ? t('mobile.notificationsOn')
      : pushPromptState === 'denied'
        ? t('mobile.notificationsDenied')
        : pushPromptState === 'unavailable'
          ? t('mobile.notificationsUnavailable')
          : t('mobile.notificationsDeferred');
  const canEnableNotifications = pushPromptState === 'not-asked' || pushPromptState === 'denied';

  const enableNotifications = async () => {
    setPushBusy(true);
    try {
      await requestPushPermission('settings');
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <Screen>
      <BrandHeader />
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.title} accessibilityRole="header">
          {role === 'customer' ? t('mobile.customerHomeTitle') : t('mobile.riderHomeTitle')}
        </Text>
        <Text style={styles.message}>
          {role === 'customer' ? t('mobile.customerHomeBody') : t('mobile.riderHomeBody')}
        </Text>

        {existingAccountNotice ? (
          <>
            <InfoBanner message={t('mobile.existingAccountNotice', { role: roleLabel })} />
            <SecondaryButton label={t('common.confirm')} onPress={clearExistingAccountNotice} />
          </>
        ) : null}

        {user !== null ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle} accessibilityRole="header">
              {t('mobile.profileTitle')}
            </Text>
            <Text style={styles.cardLine}>{t('mobile.signedInAs', { name: user.fullName })}</Text>
            <Text style={styles.cardLine}>
              {t('auth.phone')}: {user.phone}
            </Text>
            <Text style={styles.cardLine}>{roleLabel}</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle} accessibilityRole="header">
            {t('mobile.notificationsTitle')}
          </Text>
          <Text style={styles.cardLine}>{t('mobile.notificationsBody')}</Text>
          <Text style={styles.cardLine}>{notificationsStatus}</Text>
          {canEnableNotifications ? (
            <SecondaryButton
              label={t('mobile.notificationsEnable')}
              onPress={() => void enableNotifications()}
              busy={pushBusy}
            />
          ) : null}
        </View>

        <Text style={styles.version}>{t('mobile.versionLabel', { version: appVersion() })}</Text>
      </ScrollView>
      <LanguageToggle />
      <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14, paddingBottom: 24 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  message: { fontSize: 17, lineHeight: 25, color: theme.muted },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 6,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.muted },
  version: { fontSize: 14, color: theme.muted },
});
