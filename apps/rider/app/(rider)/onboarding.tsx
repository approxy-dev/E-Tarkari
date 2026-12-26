import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { ErrorState, LoadingState } from '../../src/components/discovery-ui';
import {
  RiderDocumentsCard,
  RiderOnboardingForm,
  RiderProfileSummary,
  RiderStatusCard,
} from '../../src/components/rider-ui';
import { RiderRegistrationWizard } from '../../src/components/rider-registration-ui';
import { useApp } from '../../src/lib/app-provider';
import { renderApiError } from '../../src/lib/errors';
import { useRider } from '../../src/lib/rider-provider';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';
import { RiderScreenHeader } from '../../src/components/ui';

/**
 * Onboarding / edit / resubmit (T10.06), pushed above the rider
 * tabs: the form (create before onboarding, changed-fields edit
 * after — identity numbers blank-to-keep, masked current shown),
 * then the document checklist once a profile exists to attach
 * to, and the status card so a rejected/expired rider sees the
 * reason beside the fix. Saving an identity/vehicle/licence
 * change or replacing a document returns KYC to pending; the
 * home gate and the 20 s poll pick the decision up.
 */
export default function RiderOnboardingScreen() {
  const { t, locale } = useApp();
  const { profileState, profile, refreshing, reload, refresh } = useRider();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh().catch(() => undefined)}
          tintColor={theme.primary}
        />
      }
    >
      <RiderScreenHeader
        title={t('mobile.riderRegisterPartnerTitle')}
        subtitle={t('mobile.riderTagline')}
        status={profile?.status}
      />
      {profileState.status === 'loading' ? <LoadingState /> : null}
      {profileState.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderLoadErrorTitle')}
          error={renderApiError(profileState.error, locale)}
          onRetry={reload}
        />
      ) : null}
      {profileState.status === 'ready' ? (
        <>
          {profile !== null &&
          (profile.kycStatus === 'rejected' || profile.kycStatus === 'expired') ? (
            <RiderStatusCard profile={profile} />
          ) : null}
          <RiderRegistrationWizard />
          <RiderOnboardingForm profile={profile} />
          {profile !== null ? (
            <>
              <RiderDocumentsCard profile={profile} />
              <RiderProfileSummary profile={profile} />
            </>
          ) : null}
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
});
