import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { LegalLinksCard } from '../../../src/components/legal-links-card';
import { Notice } from '../../../src/components/discovery-ui';
import {
  BankIcon,
  BellIcon,
  DocIcon,
  GlobeIcon,
  StarIcon,
  SupportIcon,
  VehicleIcon,
} from '../../../src/components/icons';
import { RiderProfileSummary } from '../../../src/components/rider-ui';
import { LanguageToggle, RiderScreenHeader, SecondaryButton } from '../../../src/components/ui';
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

  const riderName = user?.fullName ?? t('mobile.riderAccountTitle');
  const initials = riderName
    .split(' ')
    .map((part) => part.slice(0, 1))
    .slice(0, 2)
    .join('')
    .toUpperCase();
  const chevron = (
    <View style={styles.chevron} accessibilityElementsHidden>
      <View style={styles.chevronBar} />
    </View>
  );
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
      <RiderScreenHeader
        title={t('web.nav.account')}
        subtitle={t('mobile.riderAccountSubtitle')}
        status={profile?.status}
      />
      {/* Sheet partner profile card. */}
      <View style={styles.profileCard}>
        <Text style={styles.profileEyebrow}>{t('mobile.riderPartnerProfileCard')}</Text>
        <View style={styles.profileRow}>
          <View style={styles.avatar} accessibilityElementsHidden>
            <Text style={styles.avatarText} maxFontSizeMultiplier={1.2}>
              {initials}
            </Text>
          </View>
          <View style={styles.profileBody}>
            <Text style={styles.profileName} accessibilityRole="header" numberOfLines={1}>
              {riderName}
            </Text>
            {user !== null ? (
              <Text style={styles.profileLine}>
                {t('web.account.phoneLabel')}
                {': '}
                {localizeDigits(maskPhone(user.phone), locale === 'ne')}
              </Text>
            ) : null}
            {profile !== null ? (
              <Text style={styles.profileLine} numberOfLines={1}>
                {profile.addressText}
              </Text>
            ) : null}
          </View>
        </View>
        {profile !== null ? (
          <View style={styles.pillRow}>
            <View style={[styles.statPill, styles.statPillRating]}>
              <StarIcon color="#F5B301" size={14} filled />
              <Text style={styles.statPillText}>
                {t('mobile.riderRatingLine', {
                  rating: Number(profile.ratingAvg).toFixed(1),
                  count: profile.totalDeliveries,
                })}
              </Text>
            </View>
            <View style={styles.statPill}>
              <Text style={styles.statPillText}>
                {t('mobile.riderTrips', { count: profile.totalDeliveries })}
              </Text>
            </View>
            <View style={[styles.statPill, profile.kycStatus === 'approved' && styles.statPillKyc]}>
              <Text style={styles.statPillText}>
                {profile.kycStatus === 'approved'
                  ? t('mobile.riderKycVerified')
                  : `${t('mobile.riderKycStatusLabel')}: ${t(`console.admin.kyc.kycStatus.${profile.kycStatus}`)}`}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
      <Notice notice={notice} />

      {/* Sheet settings & documents list. */}
      <View style={styles.listCard}>
        <Text style={styles.listTitle} accessibilityRole="header">
          {t('mobile.riderSettingsDocuments')}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('mobile.riderDocumentsRow')}
          onPress={() => router.push('/(rider)/onboarding' as Href)}
          style={styles.listRow}
        >
          <DocIcon color={theme.ink} size={24} />
          <Text style={styles.listLabel}>{t('mobile.riderStepDocumentsShort')}</Text>
          {profile !== null ? (
            <View style={styles.approvedBadge}>
              <Text style={styles.approvedBadgeText}>
                {t(`console.admin.kyc.kycStatus.${profile.kycStatus}`)}
              </Text>
            </View>
          ) : null}
          {chevron}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('mobile.riderEditProfileRow')}
          onPress={() => router.push('/(rider)/onboarding' as Href)}
          style={styles.listRow}
        >
          <VehicleIcon color={theme.ink} size={24} />
          <Text style={styles.listLabel}>{t('mobile.riderEditProfileRow')}</Text>
          {profile !== null ? (
            <Text style={styles.listValue} numberOfLines={1}>
              {profile.vehicleNumber}
            </Text>
          ) : null}
          {chevron}
        </Pressable>
        <View style={styles.listBlock}>
          <View style={styles.listRowPlain}>
            <BellIcon color={theme.ink} size={24} />
            <Text style={styles.listLabel}>{t('mobile.notificationsTitle')}</Text>
          </View>
          <Text style={styles.cardLine}>
            {notificationsStatus} {t('mobile.notificationsBody')}
          </Text>
          {canEnableNotifications ? (
            <SecondaryButton
              label={t('mobile.notificationsEnable')}
              onPress={() => void enableNotifications()}
              busy={pushBusy}
            />
          ) : null}
        </View>
        <View style={styles.listBlock}>
          <View style={styles.listRowPlain}>
            <GlobeIcon color={theme.ink} size={24} />
            <Text style={styles.listLabel}>{t('common.language')}</Text>
            <Text style={styles.listValue}>{t(`web.languageNames.${locale}`)}</Text>
          </View>
          <Text style={styles.cardLine}>{t('mobile.languageSettingsHint')}</Text>
          <LanguageToggle onSelect={switchLanguage} />
        </View>
        <View style={styles.listBlock}>
          <View style={styles.listRowPlain}>
            <SupportIcon color={theme.ink} size={24} />
            <Text style={styles.listLabel}>{t('web.help.supportTitle')}</Text>
          </View>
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
        <View style={styles.listRowPlain}>
          <BankIcon color={theme.ink} size={24} />
          <Text style={styles.listLabel}>{t('mobile.riderEarningsTab')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('mobile.riderSeeAll')}
            onPress={() => router.push('/(rider)/(tabs)/earnings' as Href)}
            style={styles.seeAll}
          >
            <Text style={styles.seeAllText}>{t('mobile.riderSeeAll')}</Text>
          </Pressable>
          {chevron}
        </View>
      </View>

      {profile !== null ? <RiderProfileSummary profile={profile} /> : null}
      <LegalLinksCard />

      <Text style={styles.listTitle} accessibilityRole="header">
        {t('mobile.riderAccountActions')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.logout')}
        onPress={() => void signOut()}
        style={({ pressed }) => [styles.signOut, pressed && styles.signOutPressed]}
      >
        <Text style={styles.signOutText}>{t('common.logout')}</Text>
      </Pressable>
      <Text style={styles.cardLine}>
        {t('web.account.logoutDescription', { appName: t('mobile.riderAppName') })}
      </Text>
      <Text style={styles.version}>
        {t('mobile.riderAppName')}
        {' · '}
        {t('mobile.versionLabel', { version: localizeDigits(appVersion(), locale === 'ne') })}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 16,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  profileCard: { backgroundColor: theme.deep, borderRadius: 24, padding: 20, gap: 14 },
  profileEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: theme.onPrimary,
  },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 999,
    backgroundColor: '#E8EDE6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 26, fontWeight: '800', color: theme.deep },
  profileBody: { flex: 1, gap: 3 },
  profileName: { fontSize: 24, fontWeight: '800', color: theme.onPrimary },
  profileLine: { fontSize: 14, lineHeight: 20, color: 'rgba(255,255,255,0.78)' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.4)',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statPillRating: { borderColor: '#F5B301', backgroundColor: 'rgba(245,179,1,0.14)' },
  statPillKyc: { backgroundColor: theme.freshText, borderColor: theme.freshText },
  statPillText: { fontSize: 13, fontWeight: '700', color: theme.onPrimary },
  listCard: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  listTitle: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.ink,
    paddingVertical: 12,
  },
  listRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingVertical: 10,
  },
  listRowPlain: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  listBlock: {
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingVertical: 10,
    gap: 8,
  },
  listLabel: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.ink },
  listValue: { fontSize: 15, color: theme.muted, flexShrink: 1, textAlign: 'right' },
  approvedBadge: {
    backgroundColor: '#E2F3E6',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  approvedBadgeText: { fontSize: 13, fontWeight: '700', color: theme.freshText },
  chevron: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  chevronBar: {
    width: 10,
    height: 10,
    borderTopWidth: 2.2,
    borderRightWidth: 2.2,
    borderColor: theme.muted,
    transform: [{ rotate: '45deg' }],
  },
  cardLine: { fontSize: 15, lineHeight: 22, color: theme.muted },
  seeAll: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 4 },
  seeAllText: { fontSize: 15, fontWeight: '700', color: theme.primary },
  signOut: {
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: '#E3B7B3',
    borderRadius: 14,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutPressed: { backgroundColor: '#FDECEA' },
  signOutText: { fontSize: 17, fontWeight: '700', color: theme.danger },
  version: { fontSize: 14, color: theme.muted, textAlign: 'center' },
});
