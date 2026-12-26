import { localizeDigits } from '@etarkari/shared/i18n';
import { Tabs } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import {
  AccountIcon,
  CartIcon,
  CategoriesIcon,
  HeartIcon,
  HomeIcon,
  OrdersIcon,
  StoreIcon,
} from '../../../src/components/icons';
import { tabLabelFontSize } from '../../../src/lib/responsive';
import { theme } from '../../../src/lib/theme';

/**
 * Customer tabs (2026-12-23 sheet): Home / Categories / Cart /
 * Orders / Account in the bottom bar, cart badge on Cart. Stores
 * and favorites keep their routes (href: null) — reached from
 * home's see-all and the account hub — so no navigation logic is
 * lost. Icons are View-drawn (components/icons) — no icon font,
 * so they never render as tofu on device; the unread inbox count
 * badges the account tab (T10.05).
 */
export default function CustomerTabsLayout() {
  const { t, locale } = useApp();
  const { cartTotal, unreadCount } = useCustomer();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Active pill behind the icon (web bottom-nav parity).
  const pill = (focused: boolean, icon: ReactNode) => (
    <View
      style={{
        borderRadius: 999,
        paddingHorizontal: 16,
        paddingVertical: 2,
        backgroundColor: focused ? theme.soft : 'transparent',
      }}
    >
      {icon}
    </View>
  );
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: theme.card },
        headerTintColor: theme.deep,
        headerTitleAlign: 'center',
        headerTitleStyle: {
          fontFamily: theme.fontSans,
          fontSize: 17,
          fontWeight: '700',
          color: theme.ink,
        },
        headerShadowVisible: true,
        tabBarStyle: {
          backgroundColor: theme.card,
          borderTopColor: theme.hairline,
          height: 76 + insets.bottom,
          paddingTop: 9,
          paddingBottom: Math.max(12, insets.bottom),
        },
        tabBarActiveTintColor: theme.deep,
        tabBarInactiveTintColor: theme.inactive,
        tabBarLabelStyle: {
          fontFamily: theme.fontSans,
          fontSize: tabLabelFontSize(width, 5),
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('common.appName'),
          headerShown: false,
          tabBarLabel: t('web.nav.home'),
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <HomeIcon color={color} size={size} />),
        }}
      />
      <Tabs.Screen
        name="categories"
        options={{
          title: t('web.nav.categories'),
          headerShown: false,
          tabBarLabel: t('web.nav.categories'),
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <CategoriesIcon color={color} size={size} />),
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('web.nav.cart'),
          headerShown: false,
          tabBarLabel: t('web.nav.cart'),
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <CartIcon color={color} size={size} />),
          tabBarBadge:
            cartTotal > 0 ? localizeDigits(String(cartTotal), locale === 'ne') : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.lime,
            color: theme.deep,
            fontSize: 11,
            fontWeight: '800',
          },
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t('web.nav.orders'),
          headerShown: false,
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <OrdersIcon color={color} size={size} />),
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('web.nav.account'),
          headerShown: false,
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <AccountIcon color={color} size={size} />),
          tabBarBadge:
            unreadCount !== null && unreadCount > 0
              ? localizeDigits(unreadCount > 99 ? '99+' : String(unreadCount), locale === 'ne')
              : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.orangeSoft,
            color: theme.orangeText,
            fontSize: 11,
            fontWeight: '800',
          },
        }}
      />
      <Tabs.Screen
        name="stores"
        options={{
          title: t('web.nav.stores'),
          headerShown: false,
          href: null,
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <StoreIcon color={color} size={size} />),
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('web.account.favorites.title'),
          headerShown: false,
          href: null,
          tabBarIcon: ({ color, size, focused }) =>
            pill(focused, <HeartIcon color={color} size={size} filled={focused} />),
        }}
      />
    </Tabs>
  );
}
