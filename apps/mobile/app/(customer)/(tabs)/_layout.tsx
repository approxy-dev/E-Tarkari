import { Tabs } from 'expo-router';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { theme } from '../../../src/lib/theme';

/**
 * Customer tabs: home, store search, favorites, cart, orders,
 * account (T10.03/T10.04). Labels are text (no icon dependency);
 * the cart line count badges the cart tab and the unread inbox
 * count badges the account tab (T10.05).
 */
export default function CustomerTabsLayout() {
  const { t } = useApp();
  const { cartTotal, unreadCount } = useCustomer();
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
      <Tabs.Screen name="stores" options={{ title: t('web.nav.stores') }} />
      <Tabs.Screen name="favorites" options={{ title: t('web.account.favorites.title') }} />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('web.nav.cart'),
          tabBarBadge: cartTotal > 0 ? cartTotal : undefined,
          tabBarBadgeStyle: { backgroundColor: theme.orangeSoft, color: theme.orangeText },
        }}
      />
      <Tabs.Screen name="orders" options={{ title: t('web.nav.orders') }} />
      <Tabs.Screen
        name="account"
        options={{
          title: t('web.nav.account'),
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
