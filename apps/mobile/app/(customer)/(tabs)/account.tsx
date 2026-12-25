import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { AccountNavRow } from '../../../src/components/account-ui';
import { LegalLinksCard } from '../../../src/components/legal-links-card';
import { Notice, SectionTitle } from '../../../src/components/discovery-ui';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { BrandLogo, LanguageToggle, SecondaryButton } from '../../../src/components/ui';
import { badgeLabel, maskPhone } from '../../../src/lib/account';
import { appVersion, getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { renderApiError } from '../../../src/lib/errors';
import type { Locale } from '../../../src/lib/i18n';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * Account tab (T10.05): the hub — who is signed in (phone
 * masked), nav rows to profile / addresses / favorites / wallet /
 * notifications (live unread badge) / orders, settings
 * (notifications permission state + enable, language, legal
 * links, version, support), and logout. The mobile counterpart
 * of web T8.07's account home; profile/addresses/wallet/inbox
 * are pushed above the tabs. Terms/privacy/refund rows open the
 * web store's legal pages and render only when
 * EXPO_PUBLIC_WEB_URL is configured (T11.08) — no URL invented.
 */
export default function CustomerAccountScreen() {
  const {
    t,
    locale,
    setLocale,
    user,
    config,
    signOut,
    existingAccountNotice,
    clearExistingAccountNotice,
    pushPromptState,
    requestPushPermission,
    sessionStatus,
  } = useApp();
  const { unreadCount, refreshUnreadCount } = useCustomer();
  const router = useRouter();
  const [pushBusy, setPushBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const badge = badgeLabel(unreadCount, locale);
  const supportPhone = config?.supportPhone ?? '';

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

  /**
   * Language switch: the app switches immediately and the choice
   * is saved to the profile (best-effort — a failed save keeps
   * the local switch and says so, rather than reverting under
   * the customer's finger).
   */
  const switchLanguage = (next: Locale) => {
    if (next === locale) return;
    setLocale(next);
    void getApiClient()
      .operations.updateProfile({ body: { preferredLanguage: next } })
      .then(() => setNotice({ message: t('web.account.profile.saved'), isError: false }))
      .catch((error: unknown) =>
        setNotice({ message: renderApiError(error, next).message, isError: true }),
      );
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await refreshUnreadCount();
    } finally {
      setRefreshing(false);
    }
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
    >
      <View style={styles.profileCard}>
        <BrandLogo size={52} />
        <View style={styles.profileBody}>
          <Text style={styles.title} accessibilityRole="header">
            {user !== null
              ? t('web.account.welcome', { name: user.fullName })
              : t('web.account.title')}
          </Text>
          {user !== null ? (
            <Text style={styles.subtitle}>
              {t('web.account.phoneLabel')}
              {': '}
              {localizeDigits(maskPhone(user.phone), locale === 'ne')}
            </Text>
          ) : null}
          <Text style={styles.subtitle}>{t('web.account.hubDescription')}</Text>
        </View>
      </View>

      {existingAccountNotice ? (
        <>
          <Notice
            notice={{
              message: t('mobile.existingAccountNotice', {
                role: t('mobile.roleCustomerShort'),
              }),
              isError: false,
            }}
          />
          <SecondaryButton label={t('common.confirm')} onPress={clearExistingAccountNotice} />
        </>
      ) : null}
      <Notice notice={notice} />

      <AccountNavRow
        title={t('web.account.profile.title')}
        description={t('web.account.profile.description')}
        onPress={() => router.push('/(customer)/profile' as Href)}
      />
      <AccountNavRow
        title={t('web.account.addresses.title')}
        description={t('web.account.addresses.description')}
        onPress={() => router.push('/(customer)/addresses' as Href)}
      />
      <AccountNavRow
        title={t('web.account.favorites.title')}
        description={t('web.account.favorites.description')}
        onPress={() => router.push('/(customer)/(tabs)/favorites' as Href)}
      />
      <AccountNavRow
        title={t('web.account.wallet.title')}
        description={t('web.account.wallet.description')}
        onPress={() => router.push('/(customer)/wallet' as Href)}
      />
      <AccountNavRow
        title={t('web.account.notifications.title')}
        description={t('web.account.notifications.description')}
        badge={badge}
        onPress={() => router.push('/(customer)/notifications' as Href)}
      />
      <AccountNavRow
        title={t('web.orders.title')}
        description={t('web.account.ordersDescription')}
        onPress={() => router.push('/(customer)/(tabs)/orders' as Href)}
      />

      <SectionTitle title={t('mobile.settingsTitle')} />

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

      <View style={styles.card}>
        <Text style={styles.cardTitle} accessibilityRole="header">
          {t('common.language')}
        </Text>
        <Text style={styles.cardLine}>{t('mobile.languageSettingsHint')}</Text>
        <LanguageToggle onSelect={switchLanguage} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle} accessibilityRole="header">
          {t('web.help.supportTitle')}
        </Text>
        <Text style={styles.cardLine}>{t('web.help.supportBody')}</Text>
        {supportPhone !== '' ? (
          <SecondaryButton
            label={t('mobile.supportCall', {
              phone: localizeDigits(supportPhone, locale === 'ne'),
            })}
            onPress={() => void Linking.openURL(`tel:${supportPhone}`).catch(() => undefined)}
          />
        ) : (
          <Text style={styles.cardLine}>{t('mobile.supportUnavailable')}</Text>
        )}
      </View>

      <LegalLinksCard />

      <Text style={styles.version}>
        {t('mobile.versionLabel', { version: localizeDigits(appVersion(), locale === 'ne') })}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardLine}>
          {t('web.account.logoutDescription', { appName: t('common.appName') })}
        </Text>
        <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flexWrap: 'wrap',
    backgroundColor: theme.primary,
    borderRadius: 20,
    padding: 18,
  },
  profileBody: { flex: 1, minWidth: 200, gap: 3 },
  title: { fontSize: 23, fontWeight: '800', color: theme.onPrimary, letterSpacing: -0.3 },
  subtitle: { fontSize: 15, lineHeight: 21, color: theme.onPrimary },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  cardTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.muted },
  version: { fontSize: 14, color: theme.muted },
});
