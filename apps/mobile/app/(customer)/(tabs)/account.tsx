import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../../src/components/customer-header';
import { Text } from '../../../src/components/text';
import { AccountNavRow } from '../../../src/components/account-ui';
import { LegalLinksCard } from '../../../src/components/legal-links-card';
import { Notice, SectionTitle } from '../../../src/components/discovery-ui';
import { GuestPrompt } from '../../../src/components/guest-prompt';
import { LanguageToggle, SecondaryButton } from '../../../src/components/ui';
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
      <CustomerHeader bleed={20} />
      <View style={styles.profileCard}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(user?.fullName ?? t('common.appName'))
              .split(' ')
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0]?.toUpperCase())
              .join('')}
          </Text>
        </View>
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

      <SectionTitle title={t('mobile.myAccountTitle')} />
      <View style={styles.groupCard}>
        <AccountNavRow
          title={t('web.account.profile.title')}
          onPress={() => router.push('/(customer)/profile' as Href)}
        />
        <View style={styles.divider} />
        <AccountNavRow
          title={t('web.account.addresses.title')}
          onPress={() => router.push('/(customer)/addresses' as Href)}
        />
        <View style={styles.divider} />
        <AccountNavRow
          title={t('web.account.favorites.title')}
          onPress={() => router.push('/(customer)/(tabs)/favorites' as Href)}
        />
        <View style={styles.divider} />
        <AccountNavRow
          title={t('web.account.wallet.title')}
          onPress={() => router.push('/(customer)/wallet' as Href)}
        />
        <View style={styles.divider} />
        <AccountNavRow
          title={t('web.account.notifications.title')}
          badge={badge}
          onPress={() => router.push('/(customer)/notifications' as Href)}
        />
      </View>

      <SectionTitle title={t('mobile.preferencesTitle')} />
      <View style={styles.groupCard}>
        <View style={styles.settingRow}>
          <View style={styles.settingBody}>
            <Text style={styles.settingTitle}>{t('common.language')}</Text>
            <Text style={styles.settingValue}>{t(`web.languageNames.${locale}`)}</Text>
          </View>
          <LanguageToggle onSelect={switchLanguage} />
        </View>
        <View style={styles.divider} />
        <View style={styles.settingBlock}>
          <View style={styles.settingRow}>
            <Text style={styles.settingTitle}>{t('mobile.notificationsTitle')}</Text>
            <Text style={styles.settingValue}>{notificationsStatus}</Text>
          </View>
          {canEnableNotifications ? (
            <SecondaryButton
              label={t('mobile.notificationsEnable')}
              onPress={() => void enableNotifications()}
              busy={pushBusy}
            />
          ) : null}
        </View>
      </View>

      <SectionTitle title={t('mobile.helpLegalTitle')} />
      <View style={styles.groupCard}>
        {supportPhone !== '' ? (
          <AccountNavRow
            title={t('mobile.supportCall', {
              phone: localizeDigits(supportPhone, locale === 'ne'),
            })}
            onPress={() => void Linking.openURL(`tel:${supportPhone}`).catch(() => undefined)}
          />
        ) : (
          <Text style={styles.settingValue}>{t('mobile.supportUnavailable')}</Text>
        )}
        <LegalLinksCard />
      </View>

      <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
      <Text style={styles.version}>
        {t('common.appName')}
        {' · '}
        {t('mobile.versionLabel', { version: localizeDigits(appVersion(), locale === 'ne') })}
      </Text>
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
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 18,
    padding: 18,
    shadowColor: '#0B5D2E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 10,
    elevation: 2,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 20, fontWeight: '800', color: theme.onPrimary },
  profileBody: { flex: 1, minWidth: 200, gap: 3 },
  title: { fontSize: 21, fontWeight: '800', color: theme.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: 15, lineHeight: 21, color: theme.muted },
  groupCard: {
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 6,
    shadowColor: '#0B5D2E',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 1,
  },
  divider: { height: 1, backgroundColor: theme.hairline },
  settingRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
  },
  settingBlock: { gap: 8, paddingVertical: 4 },
  settingBody: { flex: 1, gap: 2 },
  settingTitle: { fontSize: 16, fontWeight: '600', color: theme.ink },
  settingValue: { fontSize: 15, color: theme.muted },
  version: { fontSize: 13, color: theme.muted, textAlign: 'center' },
});
