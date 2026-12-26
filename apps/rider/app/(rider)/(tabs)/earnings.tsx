import { useRouter, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { Text } from '../../../src/components/text';
import { Card, CardTitle } from '../../../src/components/checkout-ui';
import { EmptyState, ErrorState, LoadingState, Notice } from '../../../src/components/discovery-ui';
import {
  RiderBalanceCard,
  RiderCodCard,
  RiderEarningsHistory,
  RiderPayoutForm,
  RiderPayoutHistory,
} from '../../../src/components/rider-money-ui';
import { RiderCodLedgerCard } from '../../../src/components/rider-dashboard-ui';
import { PrimaryButton, RiderScreenHeader, SecondaryButton } from '../../../src/components/ui';
import { SavedDataNote } from '../../../src/components/offline-banner';
import { getApiClient } from '../../../src/lib/api';
import { useApp } from '../../../src/lib/app-provider';
import { formatExactMoney, type RiderPayout } from '../../../src/lib/rider-money';
import { useRider } from '../../../src/lib/rider-provider';
import { CONTENT_MAX_WIDTH, theme } from '../../../src/lib/theme';
import { usePagedList } from '../../../src/lib/use-paged-list';
import { useResource } from '../../../src/lib/use-resource';

const PAGE_SIZE = 20;

/**
 * Earnings tab (T10.08): balance, COD cash to hand in, payout
 * request, earnings history and payout/remittance history —
 * figures from `v_rider_balance` via the API, rendered exactly
 * (phase6-notes §8). Money reads need a rider profile but no KYC
 * approval (a lapsed rider must still reach their money), so the
 * only gate is onboarding; each section loads and fails
 * independently, and pull-to-refresh re-reads all three surfaces
 * so an admin-recorded remittance or payout decision lands here.
 */
export default function RiderEarningsScreen() {
  const { t, locale } = useApp();
  const router = useRouter();
  const { profile, profileState, reload: reloadProfile } = useRider();
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const onboarded = profile !== null;
  const balance = useResource(
    onboarded ? 'rider-balance' : 'rider-balance-waiting',
    async () => {
      if (!onboarded) throw new Error('not onboarded');
      return getApiClient().operations.getMyRiderBalance();
    },
    locale,
    { cacheKey: 'rider-balance', enabled: onboarded },
  );
  const earnings = usePagedList(
    onboarded ? 'rider-earnings' : 'rider-earnings-waiting',
    async (cursor) => {
      if (!onboarded) throw new Error('not onboarded');
      return getApiClient().operations.listMyRiderEarnings({
        query: { limit: PAGE_SIZE, ...(cursor === null ? {} : { cursor }) },
      });
    },
    locale,
    { cacheKey: 'rider-earnings', enabled: onboarded },
  );
  const payouts = usePagedList(
    onboarded ? 'rider-payouts' : 'rider-payouts-waiting',
    async (cursor) => {
      if (!onboarded) throw new Error('not onboarded');
      return getApiClient().operations.listMyRiderPayouts({
        query: { limit: PAGE_SIZE, ...(cursor === null ? {} : { cursor }) },
      });
    },
    locale,
    { cacheKey: 'rider-payouts', enabled: onboarded },
  );

  const refreshAll = useCallback(() => {
    balance.refresh();
    earnings.refresh();
    payouts.refresh();
  }, [balance.refresh, earnings.refresh, payouts.refresh]);

  const onPayoutSuccess = useCallback(
    (payout: RiderPayout) => {
      setNotice({
        message: t('mobile.riderMoneyRequestedSuccess', {
          amount: formatExactMoney(payout.amount, locale),
          method: payout.method === null ? '' : t(`console.admin.payouts.method.${payout.method}`),
        }),
        isError: false,
      });
      refreshAll();
    },
    [locale, refreshAll, t],
  );

  const onPayoutRefused = useCallback(
    (message: string) => {
      setNotice({ message, isError: true });
      refreshAll();
    },
    [refreshAll],
  );

  const refreshing = balance.refreshing || earnings.refreshing || payouts.refreshing;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onboarded ? refreshAll : reloadProfile}
          colors={[theme.primary]}
          tintColor={theme.primary}
        />
      }
    >
      <RiderScreenHeader
        title={t('mobile.riderEarningsCodTitle')}
        subtitle={t('mobile.riderEarningsSubtitle')}
        status={profile?.status}
      />
      {balance.state.status === 'ready' && balance.state.fromCache ? (
        <SavedDataNote savedAtMs={balance.state.savedAtMs} />
      ) : null}
      <Notice notice={notice} />

      {profileState.status === 'loading' ? <LoadingState /> : null}

      {profileState.status === 'ready' && !onboarded ? (
        <Card>
          <CardTitle title={t('mobile.riderMoneyNotOnboardedTitle')} />
          <Text style={styles.cardLine}>{t('mobile.riderMoneyNotOnboardedBody')}</Text>
          <PrimaryButton
            label={t('mobile.riderOnboardingTitle')}
            onPress={() => router.push('/(rider)/onboarding' as Href)}
          />
        </Card>
      ) : null}

      {onboarded ? (
        <>
          <RiderCodLedgerCard />
          {balance.state.status === 'loading' ? <LoadingState /> : null}
          {balance.state.status === 'error' ? (
            <ErrorState
              title={t('mobile.riderMoneyBalanceError')}
              error={balance.state.error}
              onRetry={balance.reload}
            />
          ) : null}
          {balance.state.status === 'ready' ? (
            <>
              <RiderBalanceCard balance={balance.state.data} />
              <RiderCodCard balance={balance.state.data} />
              <RiderPayoutForm
                balance={balance.state.data}
                onSuccess={onPayoutSuccess}
                onRefused={onPayoutRefused}
              />
            </>
          ) : null}

          <Card>
            <CardTitle title={t('mobile.riderMoneyEarningsTitle')} />
            {earnings.state.status === 'loading' ? <LoadingState /> : null}
            {earnings.state.status === 'error' ? (
              <ErrorState
                title={t('mobile.riderMoneyEarningsError')}
                error={earnings.state.error}
                onRetry={earnings.reload}
              />
            ) : null}
            {earnings.state.status === 'ready' && earnings.state.items.length === 0 ? (
              <EmptyState
                title={t('mobile.riderMoneyEarningsEmpty')}
                body={t('mobile.riderMoneyEarningsEmptyBody')}
              />
            ) : null}
            {earnings.state.status === 'ready' && earnings.state.items.length > 0 ? (
              <RiderEarningsHistory earnings={earnings.state.items} />
            ) : null}
            {earnings.pageError !== null ? (
              <Text style={styles.pageError} accessibilityRole="alert">
                {earnings.pageError.message}
              </Text>
            ) : null}
            {earnings.state.status === 'ready' && earnings.state.nextCursor !== null ? (
              <SecondaryButton
                label={t('mobile.riderMoneyLoadMore')}
                busy={earnings.loadingMore}
                onPress={earnings.loadMore}
              />
            ) : null}
          </Card>

          <Card>
            <CardTitle title={t('mobile.riderMoneyHistoryTitle')} />
            {payouts.state.status === 'loading' ? <LoadingState /> : null}
            {payouts.state.status === 'error' ? (
              <ErrorState
                title={t('mobile.riderMoneyHistoryError')}
                error={payouts.state.error}
                onRetry={payouts.reload}
              />
            ) : null}
            {payouts.state.status === 'ready' && payouts.state.items.length === 0 ? (
              <EmptyState
                title={t('mobile.riderMoneyHistoryEmpty')}
                body={t('mobile.riderMoneyHistoryEmptyBody')}
              />
            ) : null}
            {payouts.state.status === 'ready' && payouts.state.items.length > 0 ? (
              <RiderPayoutHistory payouts={payouts.state.items} />
            ) : null}
            {payouts.pageError !== null ? (
              <Text style={styles.pageError} accessibilityRole="alert">
                {payouts.pageError.message}
              </Text>
            ) : null}
            {payouts.state.status === 'ready' && payouts.state.nextCursor !== null ? (
              <SecondaryButton
                label={t('mobile.riderMoneyLoadMore')}
                busy={payouts.loadingMore}
                onPress={payouts.loadMore}
              />
            ) : null}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.muted },
  pageError: { fontSize: 14, lineHeight: 20, color: theme.danger },
});
