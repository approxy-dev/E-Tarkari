import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import { theme, TOUCH_TARGET } from '../lib/theme';
import { BackIcon, BellIcon, CartIcon } from './icons';
import { Text } from './text';
import { BrandLogo } from './ui';

/**
 * Stitch customer header (2026-12-26 screens): dark-green bar,
 * Boss's pin+leaf+e mark on the white rounded-rectangle tile (the
 * only place the tile is used), E-Tarkari wordmark, bell + cart
 * with live badges. `bleed` is the host screen's page padding so
 * the bar runs edge to edge inside a padded scroll body; pushed
 * screens pass `showBack` (Stitch draws no back affordance, but
 * navigation must stay reachable — it sits left of the tile).
 */
export function CustomerHeader({
  bleed = 20,
  showBack = false,
}: {
  bleed?: number;
  showBack?: boolean;
}) {
  const { t, locale } = useApp();
  const { cartTotal, unreadCount } = useCustomer();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.bar,
        {
          marginHorizontal: -bleed,
          marginTop: -bleed,
          paddingTop: 10 + insets.top,
        },
      ]}
    >
      {showBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() =>
            router.canGoBack() ? router.back() : router.replace('/(customer)' as Href)
          }
          style={styles.iconButton}
        >
          <BackIcon color={theme.onPrimary} size={24} />
        </Pressable>
      ) : null}
      <BrandLogo size={36} tile />
      <Text style={styles.wordmark} accessibilityRole="header" numberOfLines={1}>
        {t('common.appName')}
      </Text>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.nav.notifications')}
          onPress={() => router.push('/(customer)/notifications' as Href)}
          style={styles.iconButton}
        >
          <BellIcon color={theme.onPrimary} size={25} />
          {unreadCount !== null && unreadCount > 0 ? (
            <View style={[styles.badge, styles.badgeOrange]}>
              <Text style={[styles.badgeText, styles.badgeTextOrange]}>
                {localizeDigits(unreadCount > 99 ? '99+' : String(unreadCount), locale === 'ne')}
              </Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.nav.cart')}
          onPress={() => router.push('/(customer)/(tabs)/cart' as Href)}
          style={styles.iconButton}
        >
          <CartIcon color={theme.onPrimary} size={25} />
          {cartTotal > 0 ? (
            <View style={[styles.badge, styles.badgeLime]}>
              <Text style={[styles.badgeText, styles.badgeTextDeep]}>
                {localizeDigits(String(cartTotal), locale === 'ne')}
              </Text>
            </View>
          ) : null}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    backgroundColor: theme.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 12,
    minHeight: 64,
  },
  wordmark: { flex: 1, fontSize: 21, fontWeight: '800', color: theme.onPrimary },
  actions: { flexDirection: 'row', gap: 2 },
  iconButton: {
    width: TOUCH_TARGET,
    height: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeOrange: { backgroundColor: theme.orangeSoft },
  badgeLime: { backgroundColor: theme.lime },
  badgeText: { fontSize: 11.5, fontWeight: '800', color: theme.onPrimary },
  badgeTextDeep: { color: theme.deep },
  badgeTextOrange: { color: theme.orangeText },
});
