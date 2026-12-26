import { ApiClientError } from '@etarkari/shared/api-types';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { getApiClient } from '../lib/api';
import { useConnectivity } from '../lib/connectivity-provider';
import { serverActionBlocked } from '../lib/offline';
import { SavedDataNote } from './offline-banner';
import { useApp } from '../lib/app-provider';
import { formatCardMoney, formatDistanceValue, localizedName } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import type { RiderProfile } from '../lib/rider';
import {
  canReserveMore,
  reservationCountdown,
  sortPackages,
  withoutTakenPackages,
  withReleasedReservations,
  type AvailablePackage,
  type AvailablePackages,
  type PackageSort,
} from '../lib/rider-redesign';
import { useRiderOps } from '../lib/rider-ops-provider';
import { cardShadow, CONTENT_MAX_WIDTH, theme } from '../lib/theme';
import { useResource } from '../lib/use-resource';
import { Card, CardTitle, MoneyRow } from './checkout-ui';
import { Badge, Chip, EmptyState, ErrorState, LoadingState, Notice } from './discovery-ui';
import { AccentButton, InfoBanner, SecondaryButton } from './ui';

/**
 * Available packages (redesign Phase E, designs r3–r4): sort by
 * nearest/highest earning, reserve (15-minute hold) then
 * confirm-take with a live countdown, earning breakdown
 * (fee → 85% share + Rs 15 bonus), COD to collect, coarse drop
 * area only pre-claim, and a free maps deep-link to the store.
 * COD-overdue riders see the blocked state, not a raw error.
 */

type NoticeState = { message: string; isError: boolean } | null;

export function RiderPackagesPanel({ profile }: { profile: RiderProfile }) {
  const { t, locale } = useApp();
  const { refreshOps } = useRiderOps();
  const { offline: connectivityOffline } = useConnectivity();
  const [sort, setSort] = useState<PackageSort>('nearest');
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Optimistic local state: a confirm-taken card leaves the list
  // immediately and a released reservation clears at once, instead
  // of showing stale Reserved/Confirm buttons until refetch lands
  // (phone-test defect 2026-12-16).
  const [takenIds, setTakenIds] = useState<ReadonlySet<string>>(new Set());
  const [releasedIds, setReleasedIds] = useState<ReadonlySet<string>>(new Set());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const online = profile.status === 'online' || profile.status === 'busy';

  const packages = useResource<AvailablePackages>(
    online ? 'rider-packages' : 'rider-packages-offline',
    async () => {
      if (!online) throw new Error('offline');
      return getApiClient().operations.listAvailablePackages();
    },
    locale,
    { cacheKey: 'rider-packages', enabled: online },
  );

  const hasReservation =
    packages.state.status === 'ready' &&
    packages.state.data.items.some((pkg) => pkg.reservation !== null);
  useEffect(() => {
    if (!hasReservation) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasReservation]);

  // Poll while online so new packages appear without a manual pull.
  useEffect(() => {
    if (!online) return;
    const timer = setInterval(() => packages.refresh(), 20_000);
    return () => clearInterval(timer);
  }, [online]);

  const act = async (pkg: AvailablePackage, action: 'reserve' | 'confirm' | 'release') => {
    if (serverActionBlocked(connectivityOffline)) {
      setNotice({ message: t('mobile.offlineActionBlocked'), isError: true });
      return;
    }
    setBusyId(pkg.orderId);
    setNotice(null);
    try {
      const client = getApiClient();
      if (action === 'reserve') {
        await client.operations.reservePackage({ path: { orderId: pkg.orderId } });
        setReleasedIds((prev) => {
          const next = new Set(prev);
          next.delete(pkg.orderId);
          return next;
        });
      } else if (action === 'confirm') {
        await client.operations.confirmPackage({ path: { orderId: pkg.orderId } });
        setTakenIds((prev) => new Set(prev).add(pkg.orderId));
        setExpandedId((prev) => (prev === pkg.orderId ? null : prev));
        setNotice({ message: t('mobile.riderAssignmentAccepted'), isError: false });
        void refreshOps();
      } else {
        await client.operations.releasePackageReservation({ path: { orderId: pkg.orderId } });
        setReleasedIds((prev) => new Set(prev).add(pkg.orderId));
      }
      packages.refresh();
    } catch (error) {
      const code = error instanceof ApiClientError ? error.code : '';
      setNotice({
        message:
          code === 'PACKAGE_RESERVATION_EXPIRED'
            ? t('mobile.riderReservationExpired')
            : code === 'ASSIGNMENT_NOT_AVAILABLE'
              ? t('mobile.riderPackageTaken')
              : code === 'COD_OVERDUE'
                ? t('mobile.riderCodBlockedPackages')
                : renderApiError(error, locale).message,
        isError: true,
      });
      packages.refresh();
    } finally {
      setBusyId(null);
    }
  };

  if (!online) {
    return (
      <Card>
        <CardTitle title={t('mobile.riderAvailablePackages')} />
        <Text style={styles.line}>{t('mobile.riderOfflinePackages')}</Text>
      </Card>
    );
  }
  if (packages.state.status === 'loading') return <LoadingState />;
  if (packages.state.status === 'error') {
    const overdue = packages.state.error.code === 'COD_OVERDUE';
    return (
      <View style={styles.wrap}>
        {overdue ? <InfoBanner message={t('mobile.riderCodBlockedPackages')} /> : null}
        <ErrorState
          title={t('mobile.riderPackagesError')}
          error={packages.state.error}
          onRetry={packages.reload}
        />
      </View>
    );
  }

  const data = packages.state.data;
  const visible = sortPackages(
    withReleasedReservations(withoutTakenPackages(data.items, takenIds), releasedIds),
    sort,
  );
  // Taken packages still present in the stale list already count
  // against the cap; once refetch drops them the server figure does.
  const pendingTaken = data.items.filter((pkg) => takenIds.has(pkg.orderId)).length;
  const effectiveActive = data.activePackages + pendingTaken;
  const mayReserve = canReserveMore(effectiveActive, data.maxActivePackages);

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.title} accessibilityRole="header">
          {t('mobile.riderAvailablePackages')}
        </Text>
        <Badge
          label={t('mobile.riderPackageCap', {
            active: effectiveActive,
            max: data.maxActivePackages,
          })}
          tone={mayReserve ? 'green' : 'orange'}
        />
      </View>
      <View style={styles.chipRow}>
        <Chip
          label={t('mobile.riderSortNearest')}
          selected={sort === 'nearest'}
          onPress={() => setSort('nearest')}
        />
        <Chip
          label={t('mobile.riderSortEarning')}
          selected={sort === 'earning'}
          onPress={() => setSort('earning')}
        />
      </View>
      {packages.state.fromCache ? <SavedDataNote savedAtMs={packages.state.savedAtMs} /> : null}
      <Notice notice={notice} />
      {visible.length === 0 ? (
        <EmptyState title={t('mobile.riderNoPackages')} />
      ) : (
        visible.map((pkg) => {
          const storeName = localizedName(pkg.storeNameEn, pkg.storeNameNe, locale);
          const countdown =
            pkg.reservation === null
              ? null
              : reservationCountdown(pkg.reservation.expiresAt, nowMs);
          const expanded = expandedId === pkg.orderId;
          const busy = busyId === pkg.orderId;
          return (
            <View key={pkg.orderId} style={styles.requestCard}>
              <View style={styles.headerRow}>
                <View style={styles.requestPill}>
                  <Text style={styles.requestEyebrow}>{t('mobile.riderNewRequest')}</Text>
                </View>
                <Text style={styles.requestEarning}>
                  {t('mobile.riderPackageEarning', {
                    amount: formatCardMoney(pkg.earning.totalAmount, locale),
                  })}
                </Text>
              </View>
              <Text style={styles.storeName}>{storeName}</Text>
              <View style={styles.routeRow}>
                <View
                  style={[styles.routeDot, styles.routeDotPickup]}
                  accessibilityElementsHidden
                />
                <Text style={[styles.line, styles.routeText]}>
                  {t('mobile.riderPickupFrom', { store: pkg.storeAddressText })}
                </Text>
              </View>
              <View style={styles.routeRow}>
                <View style={[styles.routeDot, styles.routeDotDrop]} accessibilityElementsHidden />
                <Text style={[styles.line, styles.routeText]}>
                  {t('mobile.riderDropArea', { area: pkg.dropAreaText })}
                </Text>
              </View>
              <Text style={styles.line}>
                {t('mobile.riderPickupDistance', {
                  distance: formatDistanceValue(pkg.distanceToStoreM, locale, t),
                })}
                {pkg.deliveryDistanceM !== null
                  ? ` · ${t('mobile.riderDeliveryDistance', {
                      distance: formatDistanceValue(pkg.deliveryDistanceM, locale, t),
                    })}`
                  : ''}
                {` · ${t(pkg.itemCount === 1 ? 'mobile.riderItemsCountOne' : 'mobile.riderItemsCount', { count: pkg.itemCount })}`}
              </Text>
              <View
                style={[
                  styles.codStrip,
                  pkg.paymentMethod !== 'cod' && styles.prepaidStrip,
                ]}
              >
                <Text
                  style={[
                    styles.codLine,
                    pkg.paymentMethod !== 'cod' && styles.prepaidLine,
                  ]}
                >
                  {pkg.paymentMethod === 'cod'
                    ? t('mobile.riderCodCollectShort', {
                        amount: formatCardMoney(pkg.codAmount, locale),
                      })
                    : t('mobile.riderPrepaidShort')}
                </Text>
              </View>
              {countdown !== null ? (
                <Text style={styles.countdown} accessibilityLiveRegion="polite">
                  {t('mobile.riderReservedUntil', { time: countdown })}
                </Text>
              ) : null}

              {expanded ? (
                <View style={styles.breakdown}>
                  <Text style={styles.breakdownTitle}>{t('mobile.riderEarningBreakdown')}</Text>
                  <MoneyRow
                    label={t('mobile.riderDeliveryFee')}
                    value={formatCardMoney(pkg.earning.deliveryFee, locale)}
                  />
                  <MoneyRow
                    label={t('mobile.riderCommissionAmount', {
                      pct: pkg.earning.commissionPct,
                    })}
                    value={formatCardMoney(pkg.earning.commissionAmount, locale)}
                  />
                  <MoneyRow
                    label={t('mobile.riderBonusAmount')}
                    value={formatCardMoney(pkg.earning.bonusAmount, locale)}
                  />
                  <MoneyRow
                    label={t('mobile.riderTotalEarning')}
                    value={formatCardMoney(pkg.earning.totalAmount, locale)}
                    emphasis
                  />
                </View>
              ) : null}
              <View style={styles.buttonRow}>
                <View style={styles.buttonCell}>
                  <SecondaryButton
                    label={t('mobile.riderNavigateStore')}
                    onPress={() => void Linking.openURL(pkg.mapDeepLink).catch(() => undefined)}
                  />
                </View>
                <View style={styles.buttonCell}>
                  <SecondaryButton
                    label={expanded ? t('common.close') : t('mobile.riderPackageDetail')}
                    onPress={() => setExpandedId(expanded ? null : pkg.orderId)}
                  />
                </View>
              </View>
              {pkg.reservation === null ? (
                <AccentButton
                  label={busy ? t('mobile.riderReserving') : t('mobile.riderReserve')}
                  onPress={() => void act(pkg, 'reserve')}
                  busy={busy}
                  disabled={!mayReserve || packages.refreshing}
                />
              ) : (
                <View style={styles.buttonRow}>
                  <View style={styles.buttonCell}>
                    <SecondaryButton
                      label={t('mobile.riderReleaseReservation')}
                      onPress={() => void act(pkg, 'release')}
                      disabled={busy || packages.refreshing}
                    />
                  </View>
                  <View style={styles.buttonCell}>
                    <AccentButton
                      label={busy ? t('mobile.riderConfirmingTake') : t('mobile.riderConfirmTake')}
                      onPress={() => void act(pkg, 'confirm')}
                      busy={busy}
                      disabled={countdown === null || packages.refreshing}
                    />
                  </View>
                </View>
              )}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  title: { fontSize: 19, fontWeight: '800', color: theme.ink },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  requestCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 18,
    gap: 12,
    ...cardShadow,
  },
  requestPill: {
    backgroundColor: theme.orangeSoft,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  codStrip: {
    backgroundColor: theme.peach,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  prepaidStrip: { backgroundColor: '#EAF6EE' },
  prepaidLine: { color: theme.freshText },
  requestEyebrow: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.orangeText,
  },
  requestEarning: { fontSize: 17, fontWeight: '800', color: theme.orangeText },
  storeName: { fontSize: 17, fontWeight: '800', color: theme.ink },
  line: { fontSize: 15, lineHeight: 21, color: theme.ink },
  codLine: { fontSize: 15, fontWeight: '700', color: theme.orangeText },
  countdown: { fontSize: 16, fontWeight: '800', color: theme.primary },
  breakdown: { gap: 8, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12 },
  breakdownTitle: { fontSize: 15, fontWeight: '700', color: theme.ink },
  routeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  routeDot: { width: 14, height: 14, borderRadius: 999, marginTop: 4 },
  routeDotPickup: { backgroundColor: theme.fresh },
  routeDotDrop: { backgroundColor: theme.orange },
  routeText: { flex: 1 },
  buttonRow: { flexDirection: 'row', gap: 10 },
  buttonCell: { flex: 1 },
});
