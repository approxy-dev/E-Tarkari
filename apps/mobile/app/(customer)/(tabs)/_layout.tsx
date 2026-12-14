import { Tabs } from 'expo-router';
import { useApp } from '../../../src/lib/app-provider';
import { useCustomer } from '../../../src/lib/customer-provider';
import { theme } from '../../../src/lib/theme';

/**
 * Customer tabs (T10.03): home, store search, favorites, account.
 * Labels are text (no icon dependency); the cart line count rides
 * the account tab until the cart screen lands in T10.04.
 */
export default function CustomerTabsLayout() {
  const { t } = useApp();
  const { cartTotal } = useCustomer();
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
        name="account"
        options={{
          title: t('web.nav.account'),
          tabBarBadge: cartTotal > 0 ? cartTotal : undefined,
          tabBarBadgeStyle: { backgroundColor: theme.orange, color: theme.onPrimary },
        }}
      />
    </Tabs>
  );
}
