import { Stack } from 'expo-router';
import { useApp } from '../../src/lib/app-provider';
import { RiderProvider } from '../../src/lib/rider-provider';
import { theme } from '../../src/lib/theme';

/**
 * Rider group: tabs (home / earnings / account) with the
 * onboarding/edit screen pushed above them (T10.06). Rider state
 * (KYC profile + polling, photo/location seams) mounts here.
 * Operations (offers, current delivery) push above in T10.07 and
 * earnings/payouts fill their tab in T10.08.
 */
export default function RiderLayout() {
  const { t } = useApp();
  return (
    <RiderProvider>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.primary },
          headerTintColor: theme.onPrimary,
          headerTitleStyle: { fontWeight: '600' },
          contentStyle: { backgroundColor: theme.cream },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ title: t('mobile.riderOnboardingTitle') }} />
      </Stack>
    </RiderProvider>
  );
}
