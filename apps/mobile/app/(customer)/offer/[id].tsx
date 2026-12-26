import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../../src/components/text';
import { Badge, ErrorState, LoadingState } from '../../../src/components/discovery-ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { PrimaryButton } from '../../../src/components/ui';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { formatCardMoney, localizedName, offerDiscountLabel } from '../../../src/lib/discovery';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { useResource } from '../../../src/lib/use-resource';

/**
 * Offer detail (T10.03): the banner `offer` link target, mirroring
 * web's public offer page. Summary only — eligibility is a
 * quote-time verdict (T10.04 checkout).
 */
export default function OfferScreen() {
  const { t, locale } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const offerId = typeof params.id === 'string' ? params.id : '';
  const offer = useResource(
    `offer|${offerId}`,
    () => getApiClient().operations.getPublicOffer({ path: { id: offerId } }),
    locale,
    { cacheKey: `offer|${offerId}` },
  );

  if (offer.state.status === 'loading') {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  if (offer.state.status === 'error') {
    return (
      <View style={styles.screen}>
        <ErrorState
          title={t('mobile.offerTitle')}
          error={offer.state.error}
          onRetry={offer.reload}
        />
      </View>
    );
  }

  const data = offer.state.data;
  const title = localizedName(data.titleEn, data.titleNe, locale);
  const description = locale === 'ne' ? data.descriptionNe : data.descriptionEn;
  const endsDate = new Date(data.endsAt).toLocaleDateString(locale === 'ne' ? 'ne-NP' : 'en-GB');

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={offer.refreshing}
          onRefresh={offer.refresh}
          tintColor={theme.primary}
        />
      }
    >
      {offer.state.fromCache ? <SavedDataNote savedAtMs={offer.state.savedAtMs} /> : null}
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.badgeRow}>
        <Badge label={offerDiscountLabel(data, locale, t)} tone="orange" />
        {data.firstOrderOnly ? (
          <Badge label={t('web.catalog.offerFirstOrder')} tone="green" />
        ) : null}
      </View>
      <Text style={styles.line}>{description ?? t('mobile.offerNoDescription')}</Text>
      <Text style={styles.line}>
        {data.code !== null
          ? t('web.catalog.offerCode', { code: data.code })
          : t('web.catalog.offerAuto')}
      </Text>
      {data.minOrderAmount !== '0.00' ? (
        <Text style={styles.line}>
          {t('web.catalog.offerMinOrder', {
            amount: formatCardMoney(data.minOrderAmount, locale),
          })}
        </Text>
      ) : null}
      <Text style={styles.line}>{t('web.catalog.offerEnds', { date: endsDate })}</Text>
      {data.store !== null ? (
        <>
          <Text style={styles.line}>
            {t('web.account.favorites.atStore', {
              store: localizedName(data.store.nameEn, data.store.nameNe, locale),
            })}
          </Text>
          <PrimaryButton
            label={t('mobile.viewStore')}
            onPress={() => router.push(`/(customer)/store/${data.store?.id}` as Href)}
          />
        </>
      ) : (
        <PrimaryButton
          label={t('web.home.browseStores')}
          onPress={() => router.push('/(customer)/(tabs)/stores' as Href)}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  line: { fontSize: 16, lineHeight: 23, color: theme.muted },
});
