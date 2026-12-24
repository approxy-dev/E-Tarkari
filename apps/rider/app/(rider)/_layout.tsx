import { Stack } from 'expo-router';
import { View } from 'react-native';
import { OfflineBanner } from '../../src/components/offline-banner';
import { useApp } from '../../src/lib/app-provider';
import { RiderOpsProvider } from '../../src/lib/rider-ops-provider';
import { RiderProvider } from '../../src/lib/rider-provider';
import { theme } from '../../src/lib/theme';

/**
 * Rider group: tabs (home / earnings / account) with the
 * onboarding/edit screen pushed above them (T10.06). Rider state
 * (KYC profile + polling, photo/location seams) mounts here,
 * with operations state (offers, current delivery, location
 * streaming, T10.07) inside it so streaming and polling survive
 * tab switches. Earnings/payouts fill their tab in T10.08.
 */
export default function RiderLayout() {
  const { t } = useApp();
  return (
    <RiderProvider>
      <RiderOpsProvider>
        <View style={{ flex: 1 }}>
          <OfflineBanner />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: theme.primary },
              headerTintColor: theme.onPrimary,
              headerTitleStyle: { fontFamily: theme.fontDisplay, fontWeight: '600' },
              contentStyle: { backgroundColor: theme.cream },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="onboarding" options={{ title: t('mobile.riderOnboardingTitle') }} />
          </Stack>
        </View>
      </RiderOpsProvider>
    </RiderProvider>
  );
}
