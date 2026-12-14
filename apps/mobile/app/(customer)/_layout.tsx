import { Stack } from 'expo-router';
import { useApp } from '../../src/lib/app-provider';
import { CustomerProvider } from '../../src/lib/customer-provider';
import { theme } from '../../src/lib/theme';

/**
 * Customer group: tabs (home / stores / favorites / cart /
 * orders / account) with store, product, offer, location,
 * checkout, confirmation and order detail pushed above them
 * (T10.03/T10.04). Customer state (pin, favorites, carts,
 * checkout draft) mounts here.
 */
export default function CustomerLayout() {
  const { t } = useApp();
  return (
    <CustomerProvider>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.primary },
          headerTintColor: theme.onPrimary,
          headerTitleStyle: { fontWeight: '600' },
          contentStyle: { backgroundColor: theme.cream },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="store/[id]" options={{ title: t('web.nav.stores') }} />
        <Stack.Screen name="product/[id]" options={{ title: t('web.catalog.title') }} />
        <Stack.Screen name="offer/[id]" options={{ title: t('mobile.offerTitle') }} />
        <Stack.Screen
          name="location"
          options={{ title: t('web.location.pickerTitle'), presentation: 'modal' }}
        />
        <Stack.Screen name="checkout" options={{ title: t('web.checkout.title') }} />
        <Stack.Screen
          name="confirmation/[orderId]"
          options={{ title: t('web.checkout.confirmationTitle') }}
        />
        <Stack.Screen name="order/[id]" options={{ title: t('web.orders.title') }} />
      </Stack>
    </CustomerProvider>
  );
}
