import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { AccountNavRow } from '../../../src/components/account-ui';
import { LegalLinksCard } from '../../../src/components/legal-links-card';
import { Notice, SectionTitle } from '../../../src/components/discovery-ui';
import { RiderProfileSummary } from '../../../src/components/rider-ui';
import { LanguageToggle, SecondaryButton } from '../../../src/components/ui';
import { maskPhone } from '../../../src/lib/account';
import { appVersion, getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { renderApiError } from '../../../src/lib/errors';
import type { Locale } from '../../../src/lib/i18n';
import { useRider } from '../../../src/lib/rider-provider';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * Rider account tab (T10.06): who is signed in (phone masked),
 * the masked rider profile summary, nav to profile/vehicle edit
 * and documents/KYC status, settings (notifications permission
 * state + enable, language, legal links, version, support) and
 * logout — the customer account hub's shape (T10.05) for the
 * rider group. Legal rows open the web legal pages only when
 * EXPO_PUBLIC_WEB_URL is configured (T11.08).
 */
export default function RiderAccountScreen() {
  const { t, locale, setLocale, user, config, signOut, pushPromptState, requestPushPermission } =
    useApp();
  const { profile, refreshing, refresh } = useRider();
  const router = useRouter();
  const [pushBusy, setPushBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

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

  /** Immediate switch + best-effort profile save (customer hub rule). */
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

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh().catch(() => undefined)}
          tintColor={theme.primary}
        />
      }
    >
      <View style={styles.profileCard}>
        <View style={styles.profileRow}>
          <View style={styles.avatar} accessibilityElementsHidden>
            <Text style={styles.avatarText} maxFontSizeMultiplier={1.2}>
              {(user?.fullName ?? t('mobile.riderAppName')).slice(0, 1).toUpperCase()}
            </Text>
          </View>
          <View style={styles.profileBody}>
            <Text style={styles.profileName} accessibilityRole="header" numberOfLines={1}>
              {user !== null ? user.fullName : t('mobile.riderAccountTitle')}
            </Text>
            {user !== null ? (
              <Text style={styles.profileLine}>
                {t('web.account.phoneLabel')}
                {': '}
                {localizeDigits(maskPhone(user.phone), locale === 'ne')}
              </Text>
            ) : null}
            <Text style={styles.profileLine}>{t('mobile.riderAccountBody')}</Text>
          </View>
          {profile !== null ? (
            <View style={styles.onlinePill}>
              <Text style={styles.onlinePillText}>
                {profile.status === 'busy'
                  ? t('mobile.riderBusyDelivery')
                  : profile.status === 'online'
                    ? t('rider.online')
                    : t('rider.offline')}
              </Text>
            </View>
          ) : null}
        </View>
        {profile !== null ? (
          <View style={styles.pillRow}>
            <View style={styles.statPill}>
              <Text style={styles.statPillText}>
                {t('mobile.riderRatingLine', {
                  rating: Number(profile.ratingAvg).toFixed(1),
                  count: profile.totalDeliveries,
                })}
              </Text>
            </View>
            <View style={styles.statPill}>
              <Text style={styles.statPillText}>
                {t('mobile.riderDeliveriesLabel')}
                {': '}
                {localizeDigits(String(profile.totalDeliveries), locale === 'ne')}
              </Text>
            </View>
            <View style={styles.statPill}>
              <Text style={styles.statPillText}>
                {t('mobile.riderKycStatusLabel')}
                {': '}
                {t(`console.admin.kyc.kycStatus.${profile.kycStatus}`)}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      <Notice notice={notice} />

      <AccountNavRow
        title={t('mobile.riderEditProfileRow')}
        description={t('mobile.riderEditProfileRowBody')}
        onPress={() => router.push('/(rider)/onboarding' as Href)}
      />
      <AccountNavRow
        title={t('mobile.riderDocumentsRow')}
        description={t('mobile.riderDocumentsRowBody')}
        onPress={() => router.push('/(rider)/onboarding' as Href)}
      />
      {profile !== null ? <RiderProfileSummary profile={profile} /> : null}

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

      <View style={[styles.card, styles.signOutCard]}>
        <Text style={styles.cardLine}>
          {t('web.account.logoutDescription', { appName: t('mobile.riderAppName') })}
        </Text>
        <SecondaryButton label={t('common.logout')} onPress={() => void signOut()} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  profileCard: { backgroundColor: theme.deep, borderRadius: 20, padding: 18, gap: 14 },
  profileRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 999,
    backgroundColor: theme.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 24, fontWeight: '800', color: theme.ink },
  profileBody: { flex: 1, gap: 2 },
  profileName: { fontSize: 20, fontWeight: '800', color: theme.onPrimary },
  profileLine: { fontSize: 14, lineHeight: 20, color: theme.lime },
  onlinePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.lime,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  onlinePillText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.lime,
  },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statPill: {
    borderRadius: 999,
    backgroundColor: theme.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statPillText: { fontSize: 13, fontWeight: '700', color: theme.onPrimary },
  signOutCard: { borderColor: theme.orange },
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
