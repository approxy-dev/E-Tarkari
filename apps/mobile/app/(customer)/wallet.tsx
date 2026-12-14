import { useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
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
import { PrimaryButton, SecondaryButton } from '../../src/components/ui';
import { mergeLedgerPage, type TopupMethod, type WalletLedgerEntry } from '../../src/lib/account';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { formatCardMoney } from '../../src/lib/discovery';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { theme } from '../../src/lib/theme';

const PAGE_SIZE = 20;

/**
 * Wallet (T10.05, API T5.04): balance + keyset ledger with
 * bilingual reason labels and signed decimal-string amounts, and
 * the top-up form. Provider top-ups answer fail-loud 501 while
 * providers are disabled (initiation records nothing), so —
 * exactly like
 * checkout's eSewa/Khalti — the amount field, methods and button
 * render disabled coming-soon and no success is ever faked; the
 * amount rules are pinned in `judgeTopupAmount` for the day the
 * adapters land. Mobile counterpart of web T8.07's wallet page.
 */
export default function WalletScreen() {
  const { t, locale } = useApp();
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
    void load(null);
  }, [load]);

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
          <Text style={styles.balanceValue}>{formatCardMoney(balance, locale)}</Text>
        </View>
      ) : null}
      <SectionTitle title={t('web.account.wallet.ledgerTitle')} />
      <Notice notice={pageError === null ? null : { message: pageError.message, isError: true }} />
    </View>
  );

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
          <TopupCard />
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
 * Top-up, disabled honestly: eSewa/Khalti initiation answers 501
 * while providers are disabled, so nothing here is submittable
 * and the copy says
 * why. The balance above remains spendable at checkout.
 */
function TopupCard() {
  const { t } = useApp();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<TopupMethod>('esewa');
  const methods: TopupMethod[] = ['esewa', 'khalti'];
  return (
    <Card>
      <CardTitle title={t('web.account.wallet.topupTitle')} />
      <Text style={styles.subtitle}>{t('web.account.wallet.topupDescription')}</Text>
      <TextField
        label={t('web.account.wallet.amount')}
        value={amount}
        onChangeText={setAmount}
        placeholder={t('web.account.wallet.amountHint')}
        keyboardType="decimal-pad"
        autoCapitalize="none"
        disabled
      />
      <Text style={styles.hint}>{t('web.account.wallet.amountHint')}</Text>
      <Text style={styles.fieldLabel}>{t('web.account.wallet.method')}</Text>
      {methods.map((candidate) => (
        <View key={candidate} style={styles.methodRow}>
          <View style={styles.methodOption}>
            <OptionRow
              label={t(`order.${candidate}`)}
              detail={t('mobile.topupMethodUnavailable', { method: t(`order.${candidate}`) })}
              selected={method === candidate}
              disabled
              onPress={() => setMethod(candidate)}
            />
          </View>
          <Badge label={t('web.checkout.comingSoon')} tone="orange" />
        </View>
      ))}
      <Text style={styles.hint}>{t('web.account.wallet.topupUnavailable')}</Text>
      <PrimaryButton
        label={t('web.account.wallet.topupButton')}
        disabled
        onPress={() => undefined}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: { padding: 20, gap: 4, paddingBottom: 32 },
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
