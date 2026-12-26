import { Tabs } from 'expo-router';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../../src/lib/app-provider';
import { AccountIcon, ChartIcon, HomeIcon, PackageIcon } from '../../../src/components/icons';
import { tabLabelFontSize } from '../../../src/lib/responsive';
import { theme } from '../../../src/lib/theme';

/**
 * E-Rider tabs (design sheets): Home, Packages, Earnings, Account.
 * Each screen renders its own full-bleed Forest Night header, so the
 * stack header stays hidden. Tab bar is the sheet treatment: white,
 * hairline top border, orange active icon/label (Boss rule) with
 * the Signal Marigold indicator bar above the active tab. Icons are
 * View-drawn (components/icons) — no icon font, so they never render
 * as tofu on device.
 */
function TabIcon({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <View
        style={{
          position: 'absolute',
          top: -8,
          width: 44,
          height: 3,
          borderRadius: 2,
          backgroundColor: focused ? theme.orange : 'transparent',
        }}
      />
      {children}
    </View>
  );
}

export default function RiderTabsLayout() {
  const { t } = useApp();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
          borderTopWidth: 1,
          height: 72 + insets.bottom,
          paddingTop: 14,
          paddingBottom: Math.max(20, insets.bottom),
        },
        tabBarActiveTintColor: theme.orangeText,
        tabBarInactiveTintColor: theme.muted,
        tabBarLabelStyle: {
          fontFamily: theme.fontSans,
          fontSize: tabLabelFontSize(width, 4),
          fontWeight: '700',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('mobile.riderAppName'),
          tabBarLabel: t('web.nav.home'),
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused}>
              <HomeIcon color={color} size={size} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="packages"
        options={{
          title: t('mobile.riderPackagesTab'),
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused}>
              <PackageIcon color={color} size={size} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="earnings"
        options={{
          title: t('mobile.riderEarningsTab'),
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused}>
              <ChartIcon color={color} size={size} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('web.nav.account'),
          tabBarIcon: ({ color, size, focused }) => (
            <TabIcon focused={focused}>
              <AccountIcon color={color} size={size} />
            </TabIcon>
          ),
        }}
      />
    </Tabs>
  );
}
