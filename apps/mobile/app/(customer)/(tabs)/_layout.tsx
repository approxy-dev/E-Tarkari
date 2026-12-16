import { Tabs } from 'expo-router';
import { useWindowDimensions } from 'react-native';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import {
  AccountIcon,
  CartIcon,
  HeartIcon,
  HomeIcon,
  OrdersIcon,
  StoreIcon,
} from '../../../src/components/icons';
import { tabLabelFontSize } from '../../../src/lib/responsive';
import { theme } from '../../../src/lib/theme';

/**
 * Customer tabs: home, store search, favorites, cart, orders,
 * account (T10.03/T10.04). Icons are View-drawn (components/icons)
 * — no icon font, so they never render as tofu on device;
 * the cart line count badges the cart tab and the unread inbox
 * count badges the account tab (T10.05).
 */
export default function CustomerTabsLayout() {
  const { t } = useApp();
  const { cartTotal, unreadCount } = useCustomer();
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
        tabBarLabelStyle: { fontSize: tabLabelFontSize(width, 6), fontWeight: '600' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('common.appName'),
          tabBarLabel: t('web.nav.home'),
          tabBarIcon: ({ color, size }) => <HomeIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="stores"
        options={{
          title: t('web.nav.stores'),
          tabBarIcon: ({ color, size }) => <StoreIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('web.account.favorites.title'),
          tabBarIcon: ({ color, size, focused }) => (
            <HeartIcon color={color} size={size} filled={focused} />
          ),
          tabBarLabelStyle: {
            fontSize: Math.max(12, tabLabelFontSize(width, 6) - 1),
            fontWeight: '600',
          },
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('web.nav.cart'),
          tabBarIcon: ({ color, size }) => <CartIcon color={color} size={size} />,
          tabBarBadge: cartTotal > 0 ? cartTotal : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.orangeSoft,
            color: theme.orangeText,
            transform: [{ translateX: -14 }],
          },
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: t('web.nav.orders'),
          tabBarIcon: ({ color, size }) => <OrdersIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{
          title: t('web.nav.account'),
          tabBarIcon: ({ color, size }) => <AccountIcon color={color} size={size} />,
          tabBarBadge:
            unreadCount !== null && unreadCount > 0
              ? unreadCount > 99
                ? '99+'
                : unreadCount
              : undefined,
          tabBarBadgeStyle: { backgroundColor: theme.orangeSoft, color: theme.orangeText },
        }}
      />
    </Tabs>
  );
}
