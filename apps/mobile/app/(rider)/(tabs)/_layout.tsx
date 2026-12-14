import { Tabs } from 'expo-router';
import { useApp } from '../../../src/lib/app-provider';
import { theme } from '../../../src/lib/theme';

/**
 * Rider tabs: home (onboarding gate / KYC status / online
 * toggle), earnings (placeholder until T10.08), account
 * (T10.06). Labels are text (no icon dependency), matching the
 * customer tabs.
 */
export default function RiderTabsLayout() {
  const { t } = useApp();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.primary },
        headerTintColor: theme.onPrimary,
        headerTitleStyle: { fontWeight: '600' },
        tabBarStyle: { backgroundColor: theme.card, borderTopColor: theme.border },
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.muted,
        tabBarLabelStyle: { fontSize: 14, fontWeight: '600' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('web.nav.home') }} />
      <Tabs.Screen name="earnings" options={{ title: t('mobile.riderEarningsTab') }} />
      <Tabs.Screen name="account" options={{ title: t('web.nav.account') }} />
    </Tabs>
  );
}
