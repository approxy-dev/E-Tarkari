import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { apiBaseUrl, getAccessToken, getApiClient, uploadTimeoutSignal } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { mintIdempotencyKey, randomUuid } from '../lib/checkout';
import { formatCardMoney, moneyToPaisa } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import type { PickedPhoto } from '../lib/photo-picker';
import { formatExactMoney } from '../lib/rider-money';
import { judgeRiderDocument, kathmanduDate, type RiderProfile } from '../lib/rider';
import { uploadRiderDocumentWith, type UploadableDocument } from '../lib/rider-document-upload';
import {
  codView,
  deadlineLabel,
  earningsTotalForDay,
  judgeDepositAmount,
  weeklyEarnings,
} from '../lib/rider-redesign';
import { useRider } from '../lib/rider-provider';
import { theme } from '../lib/theme';
import { useResource } from '../lib/use-resource';
import { Card, CardTitle, MoneyRow, TextField } from './checkout-ui';
import { Badge, Chip, ErrorState, LoadingState, Notice } from './discovery-ui';
import { AccentButton, InfoBanner, SecondaryButton } from './ui';

/**
 * Money-first dashboard + COD ledger (redesign Phase E, designs
 * r2/r6): today/total earnings, COD to deposit with the 9 PM
 * deadline and overdue block, commission model, rating, weekly
 * bars, and the deposit form with optional proof upload. Figures
 * are the server's (balance + earnings + COD ledger endpoints).
 */

type NoticeState = { message: string; isError: boolean } | null;
type DepositMethod = 'cash' | 'bank' | 'esewa' | 'khalti';

export function RiderDashboardStats({ profile }: { profile: RiderProfile }) {
  const { t, locale } = useApp();
  const balance = useResource(
    'rider-dashboard-balance',
    () => getApiClient().operations.getMyRiderBalance(),
    locale,
  );
  const earnings = useResource(
    'rider-dashboard-earnings',
    () => getApiClient().operations.listMyRiderEarnings({ query: { limit: 100 } }),
    locale,
  );
  const ledger = useResource(
    'rider-dashboard-cod',
    () => getApiClient().operations.getRiderCodLedger(),
    locale,
  );
  const today = kathmanduDate(new Date());
  const todayEarnings =
    earnings.state.status === 'ready'
      ? earningsTotalForDay(earnings.state.data.items, today)
      : null;
  const totalEarnings =
    balance.state.status === 'ready'
      ? // Unpaid + already paid out = lifetime earnings the API tracks.
        (() => {
          const unpaid = moneyToPaisa(balance.state.data.earningsUnpaid) ?? 0n;
          const paid = moneyToPaisa(balance.state.data.paidOutTotal) ?? 0n;
          const total = unpaid + paid;
          return `${(total / 100n).toString()}.${(total % 100n).toString().padStart(2, '0')}`;
        })()
      : null;
  const cod = ledger.state.status === 'ready' ? codView(ledger.state.data) : null;

  const ratingLine = t(
    profile.totalDeliveries === 1 ? 'mobile.riderRatingLineOne' : 'mobile.riderRatingLine',
    { rating: Number(profile.ratingAvg).toFixed(1), count: profile.totalDeliveries },
  );
  return (
    <View style={styles.wrap}>
      {cod?.overdue ? <InfoBanner message={t('mobile.riderCodOverdue')} /> : null}
      {/* Orange earnings hero (design sheet); all text ink on orange. */}
      <View style={styles.hero}>
        <Text style={styles.heroEyebrow}>{t('mobile.riderTodayEarnings')}</Text>
        <Text style={styles.heroAmount} accessibilityRole="header">
          {todayEarnings === null ? '—' : formatCardMoney(todayEarnings, locale)}
        </Text>
        <Text style={styles.heroLine}>
          {t('mobile.riderCommissionLine', {
            pct: profile.riderCommissionRate,
            bonus: formatCardMoney(profile.perDeliveryBonus, locale),
          })}
        </Text>
        <Text style={styles.heroLine}>{ratingLine}</Text>
      </View>
      <View style={styles.statRow}>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>{t('mobile.riderTotalEarnings')}</Text>
          <Text style={styles.statValue}>
            {totalEarnings === null ? '—' : formatCardMoney(totalEarnings, locale)}
          </Text>
        </View>
        <View style={[styles.statCard, cod?.overdue && styles.statCardWarn]}>
          <Text style={styles.statLabel}>{t('mobile.riderCodToDeposit')}</Text>
          <Text style={styles.statValue}>
            {cod === null ? '—' : formatCardMoney(cod.held, locale)}
          </Text>
          {cod !== null ? (
            <Text style={styles.statHint}>
              {t('mobile.riderCodDeadline', { time: deadlineLabel(cod.deadlineHour) })}
            </Text>
          ) : null}
        </View>
      </View>
      {earnings.state.status === 'ready' ? (
        <WeeklyBars earnings={earnings.state.data.items} today={today} />
      ) : null}
    </View>
  );
}

function WeeklyBars({
  earnings,
  today,
}: {
  earnings: ReadonlyArray<{ createdAt: string; totalAmount: string }>;
  today: string;
}) {
  const { t, locale } = useApp();
  const week = weeklyEarnings(earnings, today);
  const max = Math.max(1, ...week.map((day) => Number(moneyToPaisa(day.total) ?? 0n)));
  return (
    <Card>
      <CardTitle title={t('mobile.riderWeeklyEarnings')} />
      <View style={styles.bars}>
        {week.map((day) => {
          const value = Number(moneyToPaisa(day.total) ?? 0n);
          return (
            <View key={day.day} style={styles.barCell}>
              <View
                style={[
                  styles.bar,
                  { height: Math.max(6, Math.round((value / max) * 72)) },
                  day.day === today && styles.barToday,
                ]}
                accessibilityLabel={`${day.day}: ${formatCardMoney(day.total, locale)}`}
              />
              <Text style={styles.barAmount} numberOfLines={1}>
                {formatCardMoney(day.total, locale)}
              </Text>
              <Text style={styles.barLabel}>
                {new Date(`${day.day}T00:00:00Z`).toLocaleDateString(
                  locale === 'ne' ? 'ne-NP' : 'en-US',
                  { weekday: 'short', timeZone: 'UTC' },
                )}
              </Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

export function RiderCodLedgerCard() {
  const { t, locale, config } = useApp();
  const { photoPicker } = useRider();
  const ledger = useResource(
    'rider-cod-ledger',
    () => getApiClient().operations.getRiderCodLedger(),
    locale,
  );
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<DepositMethod>('cash');
  const [reference, setReference] = useState('');
  const [proof, setProof] = useState<PickedPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);

  if (ledger.state.status === 'loading') return <LoadingState />;
  if (ledger.state.status === 'error') {
    return (
      <ErrorState
        title={t('mobile.riderCodLedgerTitle')}
        error={ledger.state.error}
        onRetry={ledger.reload}
      />
    );
  }
  const view = codView(ledger.state.data);
  const money = (value: string) => formatExactMoney(value, locale);
  // Cash/bank deposits are manual reconciliation (always possible);
  // eSewa/Khalti only when the provider is enabled in app config,
  // otherwise dimmed — never presented as live when it is not.
  const methodEnabled = (option: DepositMethod): boolean =>
    option === 'esewa'
      ? config?.esewaEnabled === true
      : option === 'khalti'
        ? config?.khaltiEnabled === true
        : true;
  const quickAmounts = ['500.00', '1000.00', '2000.00'].filter(
    (value) => judgeDepositAmount(value, view.depositable) !== null,
  );

  const pickProof = async () => {
    const outcome = await photoPicker.pickFromLibrary(1);
    if (outcome.kind === 'picked') {
      const photo = outcome.photos[0];
      if (photo === undefined || !judgeRiderDocument(photo)) {
        setNotice({ message: t('mobile.riderDocumentInvalid'), isError: true });
        return;
      }
      setProof(photo);
    } else if (outcome.kind === 'permission-denied') {
      setNotice({ message: t('mobile.riderDocumentDenied'), isError: true });
    } else if (outcome.kind === 'unavailable') {
      setNotice({ message: t('mobile.riderDocumentsUnavailable'), isError: true });
    }
  };

  const submit = async () => {
    const judged = judgeDepositAmount(amount, view.depositable);
    if (judged === null) {
      setNotice({ message: t('mobile.riderDepositInvalidAmount'), isError: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let proofUploadId: string | undefined;
      if (proof !== null && judgeRiderDocument(proof)) {
        proofUploadId = await uploadRiderDocumentWith<string>(
          'vehicle_registration',
          proof as UploadableDocument,
          {
            createUpload: (body) => getApiClient().operations.createUpload({ body }),
            confirmUpload: (uploadId) =>
              getApiClient().operations.confirmUpload({ path: { id: uploadId } }),
            // Proof reuses the private rider_document upload; the
            // "attach" step is just carrying the confirmed id into
            // the deposit body.
            attachDocument: async (_type, uploadId) => uploadId,
            putBytes: async ({ url, headers, photoUri }) => {
              const bytes = await fetch(photoUri).then((response) => response.blob());
              const put = await fetch(url, {
                method: 'PUT',
                headers,
                body: bytes,
                signal: uploadTimeoutSignal(),
              });
              if (!put.ok) throw new Error(`upload PUT ${put.status}`);
            },
            apiBaseUrl: apiBaseUrl(),
            getAccessToken,
          },
        );
      }
      await getApiClient().operations.submitCodDeposit({
        body: {
          amount: judged,
          method,
          ...(reference.trim() !== '' ? { reference: reference.trim() } : {}),
          ...(proofUploadId !== undefined ? { proofUploadId } : {}),
          idempotencyKey: mintIdempotencyKey(randomUuid),
        },
      });
      setAmount('');
      setReference('');
      setProof(null);
      setNotice({ message: t('mobile.riderDepositSubmitted'), isError: false });
      ledger.refresh();
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <Card>
        <View style={styles.headerRow}>
          <Text style={styles.eyebrow}>{t('mobile.riderCodHeld')}</Text>
          {view.overdue ? <Badge label={t('mobile.riderCodOverdue')} tone="orange" /> : null}
        </View>
        <Text style={styles.cashAmount} accessibilityRole="header">
          {money(view.held)}
        </Text>
        <View
          style={styles.capTrack}
          accessibilityRole="progressbar"
          accessibilityLabel={t('mobile.riderCodCap', { amount: money(view.capAmount) })}
          accessibilityValue={{ min: 0, max: 100, now: view.capPercent }}
        >
          <View
            style={[
              styles.capFill,
              { width: `${view.capPercent}%` },
              view.overdue && styles.capFillOverdue,
            ]}
          />
        </View>
        <Text style={styles.line}>
          {t('mobile.riderCodDeadline', { time: deadlineLabel(view.deadlineHour) })} ·{' '}
          {t('mobile.riderCodCap', { amount: money(view.capAmount) })}
        </Text>
        <View style={styles.ledgerBlock}>
          <CardTitle title={t('mobile.riderCodLedgerTitle')} />
          <MoneyRow label={t('mobile.riderCodCollected')} value={money(view.collected)} />
          <MoneyRow label={t('mobile.riderCodDeposited')} value={money(view.deposited)} />
          <MoneyRow label={t('mobile.riderCodHeld')} value={money(view.held)} emphasis />
          <MoneyRow label={t('mobile.riderCodPendingDeposit')} value={money(view.pendingDeposit)} />
        </View>
      </Card>

      <Card>
        <CardTitle title={t('mobile.riderDepositTitle')} />
        <Notice notice={notice} />
        <TextField
          label={t('mobile.riderDepositAmount')}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          autoCapitalize="none"
        />
        {view.depositable !== '0.00' ? (
          <View style={styles.chipRow}>
            {quickAmounts.map((value) => (
              <Chip
                key={value}
                label={formatCardMoney(value, locale)}
                selected={amount === value}
                onPress={() => setAmount(value)}
              />
            ))}
            <Chip
              label={formatCardMoney(view.depositable, locale)}
              selected={amount === view.depositable}
              onPress={() => setAmount(view.depositable)}
            />
          </View>
        ) : null}
        <Text style={styles.label}>{t('mobile.riderDepositMethod')}</Text>
        <View style={styles.methodGrid}>
          {(['cash', 'bank', 'esewa', 'khalti'] as const).map((option) => {
            const enabled = methodEnabled(option);
            const label = t(`console.riderAdmin.codMethod.${option}`);
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={
                  enabled ? label : `${label}. ${t('errors.PAYMENT_METHOD_UNAVAILABLE')}`
                }
                accessibilityState={{ selected: method === option, disabled: !enabled }}
                disabled={!enabled}
                onPress={() => setMethod(option)}
                style={({ pressed }) => [
                  styles.methodCell,
                  method === option && styles.methodCellSelected,
                  !enabled && styles.methodCellDisabled,
                  pressed && enabled && styles.methodCellPressed,
                ]}
              >
                <Text style={[styles.methodLabel, method === option && styles.methodLabelSelected]}>
                  {label}
                </Text>
                {!enabled ? (
                  <Text style={styles.methodHint}>{t('mobile.notificationsUnavailable')}</Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <TextField
          label={t('mobile.riderDepositReference')}
          value={reference}
          onChangeText={setReference}
          autoCapitalize="none"
          maxLength={120}
        />
        {proof !== null ? (
          <Text style={styles.line}>{t('mobile.riderDepositProofAttached')}</Text>
        ) : photoPicker.available ? (
          <SecondaryButton label={t('mobile.riderDepositProof')} onPress={() => void pickProof()} />
        ) : null}
        <AccentButton
          label={t('mobile.riderDepositSubmit')}
          onPress={() => void submit()}
          busy={busy}
          disabled={view.depositable === '0.00'}
        />
      </Card>

      <Card>
        <CardTitle title={t('mobile.riderDepositHistory')} />
        {ledger.state.data.deposits.length === 0 ? (
          <Text style={styles.line}>{t('mobile.riderDepositEmpty')}</Text>
        ) : (
          ledger.state.data.deposits.map((deposit) => (
            <View key={deposit.id} style={styles.depositRow}>
              <MoneyRow
                label={`${t(`console.riderAdmin.codMethod.${deposit.method}`)} · ${deposit.depositDate}`}
                value={money(deposit.amount)}
              />
              <Badge
                label={t(`console.riderAdmin.codStatus.${deposit.status}`)}
                tone={
                  deposit.status === 'confirmed'
                    ? 'green'
                    : deposit.status === 'pending'
                      ? 'orange'
                      : 'muted'
                }
              />
              {deposit.rejectionReason !== null ? (
                <Text style={styles.line}>{deposit.rejectionReason}</Text>
              ) : null}
            </View>
          ))
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  hero: {
    backgroundColor: theme.orange,
    borderRadius: 20,
    padding: 20,
    gap: 6,
  },
  heroEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: theme.ink,
  },
  heroAmount: { fontSize: 36, fontWeight: '800', color: theme.ink },
  heroLine: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: theme.ink },
  statRow: { flexDirection: 'row', gap: 12 },
  statCard: {
    flex: 1,
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 4,
  },
  statCardWarn: { borderColor: theme.orange, backgroundColor: theme.orangeSoft },
  statLabel: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  statValue: { fontSize: 22, fontWeight: '800', color: theme.ink },
  statHint: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: theme.orangeText },
  eyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  cashAmount: { fontSize: 34, fontWeight: '800', color: theme.ink },
  ledgerBlock: { gap: 8, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 12 },
  line: { fontSize: 14, lineHeight: 20, color: theme.muted },
  label: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, minHeight: 110 },
  barCell: { flex: 1, alignItems: 'center', gap: 5 },
  bar: { width: '72%', borderRadius: 6, backgroundColor: theme.primary },
  barToday: { backgroundColor: theme.orange },
  barAmount: { fontSize: 10, fontWeight: '700', color: theme.muted },
  barLabel: { fontSize: 12, fontWeight: '600', color: theme.muted },
  capTrack: {
    height: 10,
    borderRadius: 999,
    backgroundColor: theme.border,
    overflow: 'hidden',
  },
  capFill: { height: '100%', backgroundColor: theme.orange, borderRadius: 999 },
  capFillOverdue: { backgroundColor: theme.danger },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  methodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  methodCell: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 64,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 14,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  methodCellSelected: { borderColor: theme.primary, backgroundColor: theme.cream },
  methodCellDisabled: { opacity: 0.45 },
  methodCellPressed: { opacity: 0.85 },
  methodLabel: { fontSize: 16, fontWeight: '700', color: theme.ink, textAlign: 'center' },
  methodLabelSelected: { color: theme.primary },
  methodHint: { fontSize: 12, lineHeight: 16, color: theme.muted, textAlign: 'center' },
  depositRow: { gap: 6, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10 },
});
