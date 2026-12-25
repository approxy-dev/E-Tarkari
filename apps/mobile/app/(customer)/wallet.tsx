import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Text } from '../../src/components/text';
import { GuestPrompt } from '../../src/components/guest-prompt';
import { LedgerRow } from '../../src/components/account-ui';
import { Card, CardTitle, OptionRow, TextField } from '../../src/components/checkout-ui';
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  SectionTitle,
} from '../../src/components/discovery-ui';
import {
  initiateAndOpen,
  readPendingPayment,
  usePaymentVerification,
} from '../../src/components/online-payment-ui';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from '../../src/components/ui';
import {
  isTopupStubError,
  judgeTopupAmount,
  mergeLedgerPage,
  type TopupMethod,
  type WalletLedgerEntry,
} from '../../src/lib/account';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { formatCardMoney } from '../../src/lib/discovery';
import { enabledOnlineMethods, onlineMethodEnabled } from '../../src/lib/online-payment';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';

const PAGE_SIZE = 20;

/**
 * Wallet (T10.05, API T5.04): balance + keyset ledger with
 * bilingual reason labels and signed decimal-string amounts, and
 * the top-up form. Top-up methods follow public config (T11.06):
 * an enabled provider is selectable and initiation opens its
 * browser page, with the credit verified by polling the ledger
 * on return; a disabled provider renders disabled coming-soon
 * exactly as before, and no success is ever faked. Mobile
 * counterpart of web T8.07's wallet page.
 */
export default function WalletScreen() {
  const { t, locale, sessionStatus } = useApp();
  const router = useRouter();
  const [balance, setBalance] = useState<string | null>(null);
  const [entries, setEntries] = useState<WalletLedgerEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [pageError, setPageError] = useState<RenderedApiError | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);
  const entriesRef = useRef<WalletLedgerEntry[] | null>(null);
  entriesRef.current = entries;

  const load = useCallback(
    async (cursor: string | null) => {
      const mine = ++seq.current;
      if (cursor !== null) setLoadingMore(true);
      try {
        const wallet = await getApiClient().operations.getWallet({
          query: { limit: PAGE_SIZE, ...(cursor === null ? {} : { cursor }) },
        });
        if (mine !== seq.current) return;
        setBalance(wallet.balance);
        setEntries((current) =>
          cursor === null || current === null
            ? wallet.ledger.items
            : mergeLedgerPage(current, wallet.ledger.items),
        );
        setNextCursor(wallet.ledger.nextCursor);
        setError(null);
        setPageError(null);
      } catch (caught) {
        if (mine !== seq.current) return;
        if (cursor === null && entriesRef.current === null)
          setError(renderApiError(caught, locale));
        else setPageError(renderApiError(caught, locale));
      } finally {
        if (mine === seq.current) setLoadingMore(false);
      }
    },
    [locale],
  );

  useEffect(() => {
    if (sessionStatus === 'signed-in') void load(null);
  }, [load, sessionStatus]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load(null);
    } finally {
      setRefreshing(false);
    }
  };

  const header = (
    <View style={styles.header}>
      <Text style={styles.title} accessibilityRole="header">
        {t('web.account.wallet.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.account.wallet.description')}</Text>
      {balance !== null ? (
        <View style={styles.balanceCard}>
          <Text style={styles.balanceLabel}>{t('web.account.wallet.balanceLabel')}</Text>
          <Text style={styles.balanceValue} numberOfLines={1} adjustsFontSizeToFit>
            {formatCardMoney(balance, locale)}
          </Text>
        </View>
      ) : null}
      <SectionTitle title={t('web.account.wallet.ledgerTitle')} />
      <Notice notice={pageError === null ? null : { message: pageError.message, isError: true }} />
    </View>
  );

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (entries === null && error === null) {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <LoadingState />
      </View>
    );
  }
  if (entries === null && error !== null) {
    return (
      <View style={styles.screen}>
        <View style={styles.body}>{header}</View>
        <ErrorState
          title={t('web.account.wallet.errorTitle')}
          error={error}
          onRetry={() => void load(null)}
        />
      </View>
    );
  }
  if (entries === null) return null;

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      data={entries}
      keyExtractor={(entry) => entry.id}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
      renderItem={({ item }) => (
        <LedgerRow
          entry={item}
          onOpenOrder={(orderId) => router.push(`/(customer)/order/${orderId}` as Href)}
        />
      )}
      ListEmptyComponent={
        <EmptyState
          title={t('web.account.wallet.emptyTitle')}
          body={t('web.account.wallet.emptyDescription')}
        />
      }
      ListFooterComponent={
        <View style={styles.footer}>
          {nextCursor !== null ? (
            <SecondaryButton
              label={
                loadingMore ? t('web.account.wallet.loadingMore') : t('web.account.wallet.loadMore')
              }
              onPress={() => void load(nextCursor)}
              busy={loadingMore}
            />
          ) : null}
          <TopupCard onCredited={() => void load(null)} />
        </View>
      }
      onEndReachedThreshold={0.4}
      onEndReached={() => {
        if (nextCursor !== null && !loadingMore) void load(nextCursor);
      }}
    />
  );
}

/**
 * Top-up (T11.06): amount + method, gated by public config. With
 * no provider enabled this is the honest disabled card it always
 * was; with one enabled, initiation opens the provider browser
 * page and verification polls the ledger for the credit — the
 * balance above refreshes when it lands.
 */
function TopupCard({ onCredited }: { onCredited: () => void }) {
  const { t, locale, config } = useApp();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<TopupMethod>('esewa');
  const [amountError, setAmountError] = useState<'invalid' | 'range' | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const creditedRef = useRef(onCredited);
  creditedRef.current = onCredited;
  const verification = usePaymentVerification((decided) => {
    if (decided.kind === 'paid') creditedRef.current();
  });

  const enabled = enabledOnlineMethods(config);
  const topupLive = enabled.length > 0;
  const methodLive = onlineMethodEnabled(config, method);

  // Default to an enabled provider; resume a pending top-up trip.
  useEffect(() => {
    if (enabled.length > 0 && !enabled.includes(method)) setMethod(enabled[0]!);
  }, [config]);
  useEffect(() => {
    let cancelled = false;
    void readPendingPayment().then((pending) => {
      if (!cancelled && pending !== null && pending.kind === 'topup') {
        verification.awaitPayment(pending);
      }
    });
    return () => {
      cancelled = true;
    };
    // Mount-only resume; awaitPayment is stable.
  }, []);

  const submit = async () => {
    if (!methodLive || submittingRef.current) return;
    const judgement = judgeTopupAmount(amount);
    setAmountError(judgement.error);
    setFormError(null);
    if (judgement.amount === null) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await initiateAndOpen({
        kind: 'topup',
        orderId: null,
        method,
        amount: judgement.amount,
      });
      verification.awaitPayment(result.pending);
    } catch (caught) {
      setFormError(
        caught instanceof Error && caught.message === 'handoff-missing'
          ? t('web.payments.handoffMissing')
          : isTopupStubError(caught)
            ? t('web.account.wallet.topupUnavailable')
            : renderApiError(caught, locale).message,
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const methods: TopupMethod[] = ['esewa', 'khalti'];
  const state = verification.state;
  return (
    <Card>
      <CardTitle title={t('web.account.wallet.topupTitle')} />
      <Text style={styles.subtitle}>
        {t(
          topupLive
            ? 'web.account.wallet.topupDescriptionLive'
            : 'web.account.wallet.topupDescription',
        )}
      </Text>
      {state.kind === 'paid' ? (
        <InfoBanner message={t('web.payments.paidTopupBody')} />
      ) : state.kind === 'awaiting' ? (
        <>
          <Text style={styles.hint}>
            {t('mobile.payInBrowserBody', { method: t(`order.${state.pending.method}`) })}
          </Text>
          <Text style={styles.hint}>{t('web.payments.verifyingBody')}</Text>
        </>
      ) : (
        <>
          {state.kind === 'failed' ? <ErrorBanner message={t('web.payments.failedBody')} /> : null}
          {state.kind === 'timeout' ? (
            <>
              <InfoBanner message={t('web.payments.pendingBody')} />
              <SecondaryButton
                label={t('mobile.paymentCheckNow')}
                onPress={verification.checkAgain}
              />
            </>
          ) : null}
          <TextField
            label={t('web.account.wallet.amount')}
            value={amount}
            onChangeText={setAmount}
            placeholder={t('web.account.wallet.amountHint')}
            keyboardType="decimal-pad"
            autoCapitalize="none"
            disabled={!topupLive}
            error={
              amountError === null
                ? undefined
                : t(
                    amountError === 'range'
                      ? 'web.account.wallet.amountRange'
                      : 'web.account.wallet.amountInvalid',
                  )
            }
          />
          <Text style={styles.hint}>{t('web.account.wallet.amountHint')}</Text>
          <Text style={styles.fieldLabel}>{t('web.account.wallet.method')}</Text>
          {methods.map((candidate) => {
            const candidateLive = onlineMethodEnabled(config, candidate);
            return (
              <View key={candidate} style={styles.methodRow}>
                <View style={styles.methodOption}>
                  <OptionRow
                    label={t(`order.${candidate}`)}
                    detail={
                      candidateLive
                        ? t('web.checkout.onlineHint', { method: t(`order.${candidate}`) })
                        : t('mobile.topupMethodUnavailable', {
                            method: t(`order.${candidate}`),
                          })
                    }
                    selected={method === candidate}
                    disabled={!candidateLive}
                    onPress={() => setMethod(candidate)}
                  />
                </View>
                {!candidateLive ? (
                  <Badge label={t('web.checkout.comingSoon')} tone="orange" />
                ) : null}
              </View>
            );
          })}
          {!topupLive ? (
            <Text style={styles.hint}>{t('web.account.wallet.topupUnavailable')}</Text>
          ) : null}
          {formError !== null ? <ErrorBanner message={formError} /> : null}
          <PrimaryButton
            label={
              submitting
                ? t('web.payments.redirecting', { method: t(`order.${method}`) })
                : t('web.account.wallet.topupButton')
            }
            disabled={!methodLive || submitting}
            busy={submitting}
            onPress={() => void submit()}
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 4,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  header: { gap: 12, marginBottom: 4 },
  footer: { gap: 14, marginTop: 16 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  balanceCard: {
    backgroundColor: theme.card,
    borderColor: theme.fresh,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 4,
  },
  balanceLabel: { fontSize: 15, fontWeight: '600', color: theme.muted },
  balanceValue: { fontSize: 36, fontWeight: '700', color: theme.deep },
  methodRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  methodOption: { flex: 1 },
});
