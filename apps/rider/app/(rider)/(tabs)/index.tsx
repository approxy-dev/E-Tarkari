import { useRouter, type Href } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { ErrorState, LoadingState, Notice } from '../../../src/components/discovery-ui';
import { RiderDashboardStats } from '../../../src/components/rider-dashboard-ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { RiderOpsPanel } from '../../../src/components/rider-ops-ui';
import { RiderRegistrationWizard } from '../../../src/components/rider-registration-ui';
import {
  RiderAvailabilityCard,
  RiderDocumentsCard,
  RiderProfileSummary,
  RiderStatusCard,
} from '../../../src/components/rider-ui';
import {
  AccentButton,
  RiderScreenHeader,
  SecondaryButton,
} from '../../../src/components/ui';
import { useApp } from '../../../src/lib/app-provider';
import { renderApiError } from '../../../src/lib/errors';
import { riderGate } from '../../../src/lib/rider';
import { useRiderOps } from '../../../src/lib/rider-ops-provider';
import { useRider } from '../../../src/lib/rider-provider';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * E-Rider dashboard (redesign Phase E, design r2): not yet
 * approved → the 3-step KYC registration wizard (draft/resume,
 * pending/rejected states); approved → money-first stats
 * (today/total earnings, COD to deposit by 9 PM, commission,
 * rating), the online toggle and the operations panel (offers,
 * current delivery). Packages live in their own tab.
 */
export default function RiderHomeScreen() {
  const { t, locale, existingAccountNotice, clearExistingAccountNotice } = useApp();
  const { profileState, profile, refreshing, reload, refresh } = useRider();
  const { refreshOps } = useRiderOps();
  const router = useRouter();

  const openOnboarding = () => router.push('/(rider)/onboarding' as Href);
  const gate = profileState.status === 'ready' ? riderGate(profile) : null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void Promise.allSettled([refresh(), refreshOps()])}
          tintColor={theme.primary}
        />
      }
    >
      {gate !== 'approved' ? (
        <RiderScreenHeader
          title={t('mobile.riderAppName')}
          subtitle={t('mobile.riderPartnerNetwork')}
          status={profile?.status}
        />
      ) : null}
      {existingAccountNotice ? (
        <>
          <Notice
            notice={{
              message: t('mobile.existingAccountNotice', { role: t('mobile.roleRiderShort') }),
              isError: false,
            }}
          />
          <SecondaryButton label={t('common.confirm')} onPress={clearExistingAccountNotice} />
        </>
      ) : null}

      {profileState.status === 'ready' && profileState.fromCache ? (
        <SavedDataNote savedAtMs={profileState.savedAtMs} />
      ) : null}
      {profileState.status === 'loading' ? <LoadingState /> : null}
      {profileState.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderLoadErrorTitle')}
          error={renderApiError(profileState.error, locale)}
          onRetry={reload}
        />
      ) : null}

      {gate === 'onboarding' ? <RiderRegistrationWizard /> : null}

      {profile !== null && gate !== null && gate !== 'onboarding' ? (
        <>
          {gate === 'approved' ? (
            <>
              <RiderAvailabilityCard profile={profile} />
              <RiderDashboardStats profile={profile} />
              <View style={styles.sectionRow}>
                <Text style={styles.sectionTitle} accessibilityRole="header">
                  {t('mobile.riderNextPackage')}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.riderSeeAll')}
                  onPress={() => router.push('/(rider)/(tabs)/packages' as Href)}
                  style={styles.seeAll}
                >
                  <Text style={styles.seeAllText}>{t('mobile.riderSeeAll')}</Text>
                </Pressable>
              </View>
              <RiderOpsPanel profile={profile} />
              <AccentButton
                label={t('mobile.riderPackagesTab')}
                onPress={() => router.push('/(rider)/(tabs)/packages' as Href)}
              />
            </>
          ) : (
            <>
              <RiderStatusCard profile={profile} onFix={openOnboarding} />
              <RiderRegistrationWizard />
              <RiderDocumentsCard profile={profile} />
            </>
          )}
          {gate !== 'approved' ? <RiderProfileSummary profile={profile} /> : null}
        </>
      ) : null}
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
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 6,
  },
  sectionTitle: { fontSize: 19, fontWeight: '800', color: theme.ink },
  seeAll: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  seeAllText: { fontSize: 15, fontWeight: '700', color: theme.orangeText },
});
