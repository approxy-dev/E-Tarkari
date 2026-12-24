import { Tabs } from 'expo-router';
import { useWindowDimensions } from 'react-native';
import { useApp } from '../../../src/lib/app-provider';
import { AccountIcon, EarningsIcon, HomeIcon, PackageIcon } from '../../../src/components/icons';
import { tabLabelFontSize } from '../../../src/lib/responsive';
import { theme } from '../../../src/lib/theme';

/**
 * E-Rider tabs (redesign Phase E): dashboard, packages,
 * earnings/COD, account. Icons are View-drawn (components/icons)
 * — no icon font, so they never render as tofu on device,
 * matching the customer tabs.
 */
export default function RiderTabsLayout() {
  const { t } = useApp();
  const { width } = useWindowDimensions();
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.deep },
        headerTintColor: theme.onPrimary,
        headerTitleStyle: { fontFamily: theme.fontDisplay, fontWeight: '600' },
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
          height: 80,
          paddingTop: 6,
          paddingBottom: 14,
        },
        tabBarActiveTintColor: theme.orangeText,
        tabBarInactiveTintColor: theme.muted,
        tabBarLabelStyle: {
          fontFamily: theme.fontSans,
          fontSize: tabLabelFontSize(width, 4),
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('mobile.riderAppName'),
          tabBarLabel: t('web.nav.home'),
          tabBarIcon: ({ color, size }) => <HomeIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="packages"
        options={{
          title: t('mobile.riderPackagesTab'),
          tabBarIcon: ({ color, size }) => <PackageIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="earnings"
        options={{
          title: t('mobile.riderEarningsTab'),
          tabBarIcon: ({ color, size }) => <EarningsIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('web.nav.account'),
          tabBarIcon: ({ color, size }) => <AccountIcon color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
