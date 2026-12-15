import { useRouter, type Href } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { ErrorState, LoadingState } from '../../../src/components/discovery-ui';
import { RiderPackagesPanel } from '../../../src/components/rider-packages-ui';
import { RiderStatusCard } from '../../../src/components/rider-ui';
import { SecondaryButton } from '../../../src/components/ui';
import { useApp } from '../../../src/lib/app-provider';
import { renderApiError } from '../../../src/lib/errors';
import { riderGate } from '../../../src/lib/rider';
import { useRider } from '../../../src/lib/rider-provider';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';

/**
 * Packages tab (redesign Phase E, designs r3–r4): available
 * packages with reserve/confirm-take for approved online riders;
 * everyone else sees why packages are locked (KYC/offline).
 */
export default function RiderPackagesScreen() {
  const { t, locale } = useApp();
  const { profileState, profile, refreshing, reload, refresh } = useRider();
  const router = useRouter();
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
        {t('mobile.riderAvailablePackages')}
      </Text>
      {profileState.status === 'loading' ? <LoadingState /> : null}
      {profileState.status === 'error' ? (
        <ErrorState
          title={t('mobile.riderLoadErrorTitle')}
          error={renderApiError(profileState.error, locale)}
          onRetry={reload}
        />
      ) : null}
      {gate !== null && gate !== 'approved' ? (
        <>
          {profile !== null ? (
            <RiderStatusCard
              profile={profile}
              onFix={() => router.push('/(rider)/onboarding' as Href)}
            />
          ) : null}
          <SecondaryButton
            label={t('mobile.riderOnboardingTitle')}
            onPress={() => router.push('/(rider)/onboarding' as Href)}
          />
        </>
      ) : null}
      {gate === 'approved' && profile !== null ? <RiderPackagesPanel profile={profile} /> : null}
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
  title: { fontSize: 24, fontWeight: '800', color: theme.ink },
});
