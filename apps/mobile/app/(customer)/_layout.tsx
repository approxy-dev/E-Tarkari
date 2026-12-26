import { Stack } from 'expo-router';
import { View } from 'react-native';
import { Text } from '../../src/components/text';
import { CheckoutDraftBanner, OfflineBanner } from '../../src/components/offline-banner';
import { useApp } from '../../src/lib/app-provider';
import { CustomerProvider } from '../../src/lib/customer-provider';
import { theme } from '../../src/lib/theme';

/**
 * Customer group: tabs (home / stores / favorites / cart /
 * orders / account) with store, product, offer, location,
 * checkout, confirmation, order detail and the account screens
 * (profile / addresses / wallet / notifications) pushed above
 * them (T10.03–T10.05). Customer state (pin, favorites, carts,
 * checkout draft, unread badge) mounts here.
 */
export default function CustomerLayout() {
  const { t } = useApp();
  return (
    <CustomerProvider>
      <View style={{ flex: 1 }}>
        <OfflineBanner />
        <CheckoutDraftBanner />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: theme.primary },
            headerTintColor: theme.onPrimary,
            headerTitleAlign: 'center',
            headerTitleStyle: {
              fontFamily: theme.fontSans,
              fontSize: 17,
              fontWeight: '700',
              color: theme.onPrimary,
            },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: theme.page },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="catalog"
            options={{ headerShown: false, title: t('web.catalog.pageTitle') }}
          />
          <Stack.Screen
            name="categories"
            options={{ headerShown: false, title: t('web.nav.categories') }}
          />
          <Stack.Screen
            name="store/[id]"
            options={{ headerShown: false, title: t('web.nav.stores') }}
          />
          <Stack.Screen
            name="product/[id]"
            options={{ headerShown: false, title: t('web.catalog.title') }}
          />
          <Stack.Screen name="offer/[id]" options={{ title: t('mobile.offerTitle') }} />
          <Stack.Screen
            name="location"
            options={{ title: t('web.location.pickerTitle'), presentation: 'modal' }}
          />
          <Stack.Screen
            name="checkout"
            options={{
              headerShown: false,
              title: t('web.checkout.title'),
              headerRight: () => (
                <Text style={{ fontSize: 14, color: theme.muted }}>
                  {'3 ' + t('common.of') + ' 3'}
                </Text>
              ),
            }}
          />
          <Stack.Screen
            name="confirmation/[orderId]"
            options={{ title: t('web.checkout.confirmationTitle') }}
          />
          <Stack.Screen
            name="order/[id]"
            options={{ headerShown: false, title: t('web.orders.title') }}
          />
          <Stack.Screen name="profile" options={{ title: t('web.account.profile.title') }} />
          <Stack.Screen name="addresses" options={{ title: t('web.account.addresses.title') }} />
          <Stack.Screen name="wallet" options={{ title: t('web.account.wallet.title') }} />
          <Stack.Screen
            name="notifications"
            options={{ headerShown: false, title: t('web.account.notifications.title') }}
          />
        </Stack>
      </View>
    </CustomerProvider>
  );
}
