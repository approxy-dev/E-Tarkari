import { Tabs } from 'expo-router';
import { useWindowDimensions } from 'react-native';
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
  const { t } = useApp();
  const { cartTotal, unreadCount } = useCustomer();
  const { width } = useWindowDimensions();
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
          height: 76,
          paddingTop: 7,
          paddingBottom: 12,
        },
        tabBarActiveTintColor: theme.deep,
        tabBarInactiveTintColor: '#7A7F7A',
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
          tabBarIcon: ({ color, size }) => <HomeIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="categories"
        options={{
          title: t('web.nav.categories'),
          tabBarLabel: t('web.nav.categories'),
          tabBarIcon: ({ color, size }) => <CategoriesIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('web.nav.cart'),
          headerShown: false,
          tabBarLabel: cartTotal > 0 ? `${t('web.nav.cart')} ${cartTotal}` : t('web.nav.cart'),
          tabBarIcon: ({ color, size }) => <CartIcon color={color} size={size} />,
          tabBarBadge: cartTotal > 0 ? cartTotal : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.deep,
            color: theme.onPrimary,
            fontSize: 11,
            fontWeight: '800',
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
          tabBarBadgeStyle: {
            backgroundColor: theme.orange,
            color: theme.onPrimary,
            fontSize: 11,
            fontWeight: '800',
          },
        }}
      />
      <Tabs.Screen
        name="stores"
        options={{
          title: t('web.nav.stores'),
          href: null,
          tabBarIcon: ({ color, size }) => <StoreIcon color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: t('web.account.favorites.title'),
          href: null,
          tabBarIcon: ({ color, size, focused }) => (
            <HeartIcon color={color} size={size} filled={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
