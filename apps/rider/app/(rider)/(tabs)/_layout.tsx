import { Tabs } from 'expo-router';
import { useWindowDimensions } from 'react-native';
import { useApp } from '../../../src/lib/app-provider';
import { tabLabelFontSize } from '../../../src/lib/responsive';
import { theme } from '../../../src/lib/theme';

/**
 * E-Rider tabs (redesign Phase E): dashboard, packages,
 * earnings/COD, account. Labels are text (no icon dependency),
 * matching the customer tabs.
 */
export default function RiderTabsLayout() {
  const { t } = useApp();
  const { width } = useWindowDimensions();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.primary },
        headerTintColor: theme.onPrimary,
        headerTitleStyle: { fontWeight: '600' },
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
          height: 80,
          paddingTop: 6,
          paddingBottom: 14,
        },
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.muted,
        tabBarLabelStyle: { fontSize: tabLabelFontSize(width, 4), fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('mobile.riderAppName'), tabBarLabel: t('web.nav.home') }}
      />
      <Tabs.Screen name="packages" options={{ title: t('mobile.riderPackagesTab') }} />
      <Tabs.Screen name="earnings" options={{ title: t('mobile.riderEarningsTab') }} />
      <Tabs.Screen name="account" options={{ title: t('web.nav.account') }} />
    </Tabs>
  );
}
