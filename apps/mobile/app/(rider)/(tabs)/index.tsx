import { useRouter, type Href } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { ErrorState, LoadingState, Notice } from '../../../src/components/discovery-ui';
import {
  RiderAvailabilityCard,
  RiderDocumentsCard,
  RiderOnboardingForm,
  RiderProfileSummary,
  RiderStatusCard,
} from '../../../src/components/rider-ui';
import { SecondaryButton } from '../../../src/components/ui';
import { useApp } from '../../../src/lib/app-provider';
import { renderApiError } from '../../../src/lib/errors';
import { riderGate } from '../../../src/lib/rider';
import { useRider } from '../../../src/lib/rider-provider';
import { theme } from '../../../src/lib/theme';

/**
 * Rider home (T10.06): the onboarding gate. Not onboarded → the
 * onboarding form; pending → status + document checklist;
 * rejected/expired → reason + fix/resubmit; approved → the
 * online toggle (admin approval is what unlocks it; the API
 * still judges KYC + fresh pin on the call). Loading and
 * error+retry are classified states, never a blank screen.
 * Offers/current delivery land here in T10.07.
 */
export default function RiderHomeScreen() {
  const { t, locale, user, existingAccountNotice, clearExistingAccountNotice } = useApp();
  const { profileState, profile, refreshing, reload, refresh } = useRider();
  const router = useRouter();

  const openOnboarding = () => router.push('/(rider)/onboarding' as Href);
  const gate = profileState.status === 'ready' ? riderGate(profile) : null;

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
      <Text style={styles.title} accessibilityRole="header">
        {t('mobile.riderHomeTitle')}
      </Text>
      {user !== null ? (
        <Text style={styles.subtitle}>{t('mobile.signedInAs', { name: user.fullName })}</Text>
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

      {profileState.status === 'loading' ? <LoadingState /> : null}
      {profileState.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderLoadErrorTitle')}
          error={renderApiError(profileState.error, locale)}
          onRetry={reload}
        />
      ) : null}

      {gate === 'onboarding' ? <RiderOnboardingForm profile={null} /> : null}

      {profile !== null && gate !== null && gate !== 'onboarding' ? (
        <>
          {gate === 'approved' ? (
            <RiderAvailabilityCard profile={profile} />
          ) : (
            <>
              <RiderStatusCard profile={profile} onFix={openOnboarding} />
              <RiderDocumentsCard profile={profile} />
            </>
          )}
          <RiderProfileSummary profile={profile} />
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: { padding: 20, gap: 14, paddingBottom: 32 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
});
