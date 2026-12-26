import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './text';
import { getApiClient } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { useConnectivity } from '../lib/connectivity-provider';
import { serverActionBlocked } from '../lib/offline';
import { mintIdempotencyKey, randomUuid } from '../lib/checkout';
import { renderApiError } from '../lib/errors';
import { formatCount, formatOrderDate, formatOrderNumber } from '../lib/orders';
import {
  absoluteMoney,
  balanceView,
  earningStatusTone,
  formatExactMoney,
  groupEarningsByDay,
  isRemittance,
  judgeAccountRef,
  maskAccountRef,
  payoutAttemptFor,
  payoutEligibility,
  payoutFingerprint,
  payoutRefusal,
  payoutStatusTone,
  RIDER_PAYOUT_METHODS,
  type AccountRefError,
  type PayoutAttempt,
  type RiderPayout,
  type RiderPayoutDetail,
  type RiderPayoutMethod,
} from '../lib/rider-money';
import type { RiderBalance, RiderEarning } from '../lib/rider-ops';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { Card, CardTitle, MoneyRow, OptionRow } from './checkout-ui';
import { Badge } from './discovery-ui';
import { PrimaryButton, SecondaryButton } from './ui';

/**
 * Rider money building blocks (T10.08): balance card, COD
 * remittance guidance, the payout request form (method +
 * masked account entry + confirm summary), earnings history
 * grouped by Kathmandu day and payout/remittance history with
 * expandable bundled deliveries. Figures render exactly as the
 * API sent them (decimal strings, paisa always shown); sign is
 * carried by label + signed figure, never colour alone. The
 * account reference lives only in form state, is shown masked
 * at confirm, and is cleared on success — never persisted or
 * logged.
 */

/** A Kathmandu calendar day (`YYYY-MM-DD`) as a localised date label. */
function formatDayLabel(date: string, locale: 'en' | 'ne'): string {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    return date;
  }
}

export function RiderBalanceCard({ balance }: { balance: RiderBalance }) {
  const { t, locale } = useApp();
  const view = balanceView(balance);
  const money = (amount: string) => formatExactMoney(amount, locale);
  return (
    <Card>
      <CardTitle title={t('mobile.riderMoneyBalanceTitle')} />
      <Text style={styles.netLabel}>
        {view.netSign === 'negative'
          ? t('mobile.riderMoneyNetOwed')
          : t('mobile.riderMoneyNetPayable')}
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.netAmount, view.netSign === 'negative' && styles.netAmountNegative]}
        accessibilityLabel={`${
          view.netSign === 'negative'
            ? t('mobile.riderMoneyNetOwed')
            : t('mobile.riderMoneyNetPayable')
        }: ${money(balance.netPayable)}`}
      >
        {money(balance.netPayable)}
      </Text>
      <Text style={styles.hint}>
        {view.netSign === 'negative'
          ? t('mobile.riderMoneyNetNegativeHint')
          : view.netSign === 'positive'
            ? t('mobile.riderMoneyNetPositiveHint')
            : t('mobile.riderMoneyNetZeroHint')}
      </Text>
      <View style={styles.rows}>
        <MoneyRow
          label={t('mobile.riderMoneyEarningsUnpaid')}
          value={money(balance.earningsUnpaid)}
        />
        {view.hasOpenPayout ? (
          <MoneyRow
            label={t('mobile.riderMoneyOpenPayout')}
            value={money(balance.openPayoutAmount)}
          />
        ) : null}
        <MoneyRow label={t('mobile.riderMoneyCodCollected')} value={money(balance.codCollected)} />
        <MoneyRow label={t('mobile.riderMoneyCodRemitted')} value={money(balance.codRemitted)} />
        <MoneyRow
          label={t('mobile.riderMoneyCodOutstanding')}
          value={money(balance.codOutstanding)}
          emphasis={view.codHeld}
        />
        <MoneyRow label={t('mobile.riderMoneyAvailable')} value={money(balance.availableBalance)} />
        <MoneyRow label={t('mobile.riderMoneyPaidOut')} value={money(balance.paidOutTotal)} />
      </View>
    </Card>
  );
}

export function RiderCodCard({ balance }: { balance: RiderBalance }) {
  const { t, locale } = useApp();
  const view = balanceView(balance);
  const money = (amount: string) => formatExactMoney(amount, locale);
  return (
    <Card>
      <CardTitle title={t('mobile.riderMoneyCodTitle')} />
      {view.codHeld ? (
        <>
          <Text style={styles.codAmount} numberOfLines={1} adjustsFontSizeToFit>
            {money(balance.codOutstanding)}
          </Text>
          <Text style={styles.body}>
            {t('mobile.riderMoneyCodGuidance', { amount: money(balance.codOutstanding) })}
          </Text>
          <Text style={styles.hint}>{t('mobile.riderMoneyCodPartialNote')}</Text>
        </>
      ) : (
        <Text style={styles.body}>{t('mobile.riderMoneyCodNone')}</Text>
      )}
      <Text style={styles.hint}>
        {t('mobile.riderMoneyCodToday', { amount: money(balance.codToday.codCollected) })}
        {' · '}
        {balance.codToday.orders === 1
          ? t('mobile.riderMoneyCodDayOrdersOne')
          : t('mobile.riderMoneyCodDayOrders', {
              count: formatCount(balance.codToday.orders, locale),
            })}
      </Text>
      {balance.codRecentDays.length > 0 ? (
        <View style={styles.rows}>
          <Text style={styles.subTitle}>{t('mobile.riderMoneyCodRecentTitle')}</Text>
          {balance.codRecentDays.map((day) => (
            <MoneyRow
              key={day.date}
              label={`${formatDayLabel(day.date, locale)} · ${
                day.orders === 1
                  ? t('mobile.riderMoneyCodDayOrdersOne')
                  : t('mobile.riderMoneyCodDayOrders', {
                      count: formatCount(day.orders, locale),
                    })
              }`}
              value={money(day.codCollected)}
            />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const METHOD_DETAIL_KEYS: Record<RiderPayoutMethod, string> = {
  bank: 'mobile.riderMoneyMethodBankDetail',
  esewa: 'mobile.riderMoneyMethodEsewaDetail',
  khalti: 'mobile.riderMoneyMethodKhaltiDetail',
  cash: 'mobile.riderMoneyMethodCashDetail',
};

const ACCOUNT_ERROR_KEYS: Record<AccountRefError, string> = {
  required: 'mobile.riderMoneyAccountRequired',
  tooShort: 'mobile.riderMoneyAccountTooShort',
  tooLong: 'mobile.riderMoneyAccountTooLong',
  shape: 'mobile.riderMoneyAccountShape',
  notAllowedForCash: 'mobile.riderMoneyAccountShape',
};

export function RiderPayoutForm({
  balance,
  onSuccess,
  onRefused,
}: {
  balance: RiderBalance;
  onSuccess: (payout: RiderPayout) => void;
  /** A server refusal (or conflict) with its rider-facing message. */
  onRefused: (message: string) => void;
}) {
  const { t, locale } = useApp();
  const { offline } = useConnectivity();
  const eligibility = payoutEligibility(balance);
  const [method, setMethod] = useState<RiderPayoutMethod>('esewa');
  const [accountRef, setAccountRef] = useState('');
  const [showAccount, setShowAccount] = useState(false);
  const [accountError, setAccountError] = useState<AccountRefError | null>(null);
  const [step, setStep] = useState<'entry' | 'confirm'>('entry');
  const [busy, setBusy] = useState(false);
  const attemptRef = useRef<PayoutAttempt | null>(null);
  const money = (amount: string) => formatExactMoney(amount, locale);

  if (!eligibility.ok) {
    return (
      <Card>
        <CardTitle title={t('mobile.riderMoneyPayoutTitle')} />
        <Text style={styles.body}>
          {eligibility.reason === 'nothing_to_pay_out'
            ? t('mobile.riderMoneyBlockedNothing')
            : eligibility.reason === 'cod_cash_held'
              ? t('mobile.riderMoneyBlockedCod', {
                  amount: money(eligibility.codOutstanding ?? balance.codOutstanding),
                })
              : t('mobile.riderMoneyBlockedOpen', {
                  amount: money(eligibility.openPayoutAmount ?? balance.openPayoutAmount),
                })}
        </Text>
        <Text style={styles.hint}>{t('mobile.riderEarningsPayoutNote')}</Text>
      </Card>
    );
  }

  const bundleAmount = eligibility.bundleAmount;
  const verdict = judgeAccountRef(method, accountRef);

  const review = () => {
    if (!verdict.ok) {
      setAccountError(verdict.error);
      return;
    }
    setAccountError(null);
    setStep('confirm');
  };

  const submit = async () => {
    if (!verdict.ok || busy) return;
    if (serverActionBlocked(offline)) {
      onRefused(t('mobile.offlineActionBlocked'));
      return;
    }
    const fingerprint = payoutFingerprint(method, verdict.accountRef);
    const attempt = payoutAttemptFor(attemptRef.current, fingerprint, () =>
      mintIdempotencyKey(randomUuid),
    );
    attemptRef.current = attempt;
    setBusy(true);
    try {
      const payout = await getApiClient().operations.requestMyRiderPayout({
        body: {
          method,
          ...(verdict.accountRef === null ? {} : { accountRef: verdict.accountRef }),
          idempotencyKey: attempt.key,
        },
      });
      // Success: the full reference leaves state immediately;
      // only the masked form in the response is ever shown.
      attemptRef.current = null;
      setAccountRef('');
      setShowAccount(false);
      setStep('entry');
      onSuccess(payout);
    } catch (error) {
      const refusal = payoutRefusal(error);
      if (refusal.kind === 'idempotencyConflict') {
        attemptRef.current = null;
        setStep('entry');
        onRefused(t('mobile.riderMoneyConflict'));
      } else if (refusal.kind === 'exceedsBalance') {
        setStep('entry');
        onRefused(
          refusal.reason === 'nothing_to_pay_out'
            ? t('mobile.riderMoneyRefusedNothing')
            : refusal.reason === 'cod_cash_held'
              ? t('mobile.riderMoneyRefusedCod', {
                  amount: money(refusal.codOutstanding ?? balance.codOutstanding),
                })
              : refusal.reason === 'open_payout_exists'
                ? t('mobile.riderMoneyRefusedOpen')
                : t('mobile.riderMoneyRefusedExceeds', {
                    amount: money(refusal.availableBalance ?? balance.availableBalance),
                  }),
        );
      } else {
        // Network/server/validation: keep the attempt key so a
        // retry replays instead of double-requesting.
        onRefused(renderApiError(error, locale).message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (step === 'confirm' && verdict.ok) {
    return (
      <Card>
        <CardTitle title={t('mobile.riderMoneyConfirmTitle')} />
        <View style={styles.rows}>
          <MoneyRow
            label={t('mobile.riderMoneyConfirmAmount')}
            value={money(bundleAmount)}
            emphasis
          />
          <MoneyRow
            label={t('mobile.riderMoneyConfirmMethod')}
            value={t(`console.admin.payouts.method.${method}`)}
          />
          <MoneyRow
            label={t('mobile.riderMoneyConfirmAccount')}
            value={
              verdict.accountRef === null
                ? t('mobile.riderMoneyConfirmCashAccount')
                : maskAccountRef(verdict.accountRef)
            }
          />
        </View>
        <Text style={styles.hint}>{t('mobile.riderMoneyConfirmNote')}</Text>
        <PrimaryButton
          label={busy ? t('mobile.riderMoneySubmitting') : t('mobile.riderMoneyConfirmSubmit')}
          busy={busy}
          onPress={() => void submit()}
        />
        <SecondaryButton
          label={t('mobile.riderMoneyEdit')}
          disabled={busy}
          onPress={() => setStep('entry')}
        />
      </Card>
    );
  }

  return (
    <Card>
      <CardTitle title={t('mobile.riderMoneyPayoutTitle')} />
      <Text style={styles.body}>
        {t('mobile.riderMoneyPayoutAmountNote', { amount: money(bundleAmount) })}
      </Text>
      <Text style={styles.subTitle}>{t('mobile.riderMoneyMethodTitle')}</Text>
      <View style={styles.options} accessibilityRole="radiogroup">
        {RIDER_PAYOUT_METHODS.map((option) => (
          <OptionRow
            key={option}
            label={t(`console.admin.payouts.method.${option}`)}
            detail={t(METHOD_DETAIL_KEYS[option])}
            selected={method === option}
            onPress={() => {
              setMethod(option);
              setAccountError(null);
              if (option === 'cash') setAccountRef('');
            }}
          />
        ))}
      </View>
      {method !== 'cash' ? (
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>{t('mobile.riderMoneyAccountLabel')}</Text>
          <View style={styles.accountRow}>
            <TextInput
              value={accountRef}
              onChangeText={(value) => {
                setAccountRef(value);
                setAccountError(null);
              }}
              placeholder={t('mobile.riderMoneyAccountPlaceholder')}
              placeholderTextColor={theme.muted}
              accessibilityLabel={t('mobile.riderMoneyAccountLabel')}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry={!showAccount}
              maxLength={100}
              style={styles.accountInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                showAccount ? t('mobile.riderMoneyAccountHide') : t('mobile.riderMoneyAccountShow')
              }
              accessibilityState={{ selected: showAccount }}
              onPress={() => setShowAccount((shown) => !shown)}
              style={({ pressed }) => [styles.showButton, pressed && styles.showButtonPressed]}
            >
              <Text style={styles.showButtonText}>
                {showAccount
                  ? t('mobile.riderMoneyAccountHide')
                  : t('mobile.riderMoneyAccountShow')}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.hint}>{t('mobile.riderMoneyAccountHint')}</Text>
          {accountError !== null ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {t(ACCOUNT_ERROR_KEYS[accountError])}
            </Text>
          ) : null}
        </View>
      ) : null}
      <PrimaryButton label={t('mobile.riderMoneyReview')} onPress={review} />
    </Card>
  );
}

function EarningRow({ earning }: { earning: RiderEarning }) {
  const { t, locale } = useApp();
  const money = (amount: string) => formatExactMoney(amount, locale);
  const nonzero = (amount: string) => amount !== '0.00' && amount !== '0' && amount !== '-0.00';
  return (
    <View style={styles.historyRow}>
      <View style={styles.rowHeader}>
        <Text style={styles.rowTitle}>
          {t('mobile.riderOrderNumber', {
            number: formatOrderNumber(earning.orderNumber, locale),
          })}
        </Text>
        <Badge
          label={t(`console.admin.payouts.earningStatus.${earning.status}`)}
          tone={earningStatusTone(earning.status)}
        />
      </View>
      <Text style={styles.hint}>
        {formatOrderDate(earning.deliveredAt ?? earning.createdAt, locale)}
      </Text>
      <View style={styles.rows}>
        <MoneyRow label={t('mobile.riderMoneyBaseFee')} value={money(earning.baseFee)} />
        {nonzero(earning.distanceBonus) ? (
          <MoneyRow
            label={t('mobile.riderMoneyDistanceBonus')}
            value={money(earning.distanceBonus)}
          />
        ) : null}
        {nonzero(earning.tipAmount) ? (
          <MoneyRow label={t('mobile.riderMoneyTip')} value={money(earning.tipAmount)} />
        ) : null}
        {nonzero(earning.adjustment) ? (
          <MoneyRow label={t('mobile.riderMoneyAdjustment')} value={money(earning.adjustment)} />
        ) : null}
        <MoneyRow
          label={t('mobile.riderMoneyEarningTotal')}
          value={money(earning.totalAmount)}
          emphasis
        />
      </View>
      {earning.payoutId !== null && earning.status !== 'paid' ? (
        <Text style={styles.hint}>{t('mobile.riderMoneyInPayout')}</Text>
      ) : null}
    </View>
  );
}

export function RiderEarningsHistory({ earnings }: { earnings: RiderEarning[] }) {
  const { t, locale } = useApp();
  return (
    <View style={styles.groups}>
      {groupEarningsByDay(earnings).map((group) => (
        <View key={group.date} style={styles.group}>
          <View style={styles.rowHeader}>
            <Text style={styles.subTitle} accessibilityRole="header">
              {formatDayLabel(group.date, locale)}
            </Text>
            <Text style={styles.dayTotal}>
              {t('mobile.riderMoneyDayTotal')}: {formatExactMoney(group.totalAmount, locale)}
            </Text>
          </View>
          {group.items.map((earning) => (
            <EarningRow key={earning.id} earning={earning} />
          ))}
        </View>
      ))}
    </View>
  );
}

type DetailState =
  | { status: 'loading' }
  | { status: 'ready'; detail: RiderPayoutDetail }
  | { status: 'error'; message: string };

function PayoutRow({ payout }: { payout: RiderPayout }) {
  const { t, locale } = useApp();
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const money = (amount: string) => formatExactMoney(amount, locale);
  const remittance = isRemittance(payout);

  const toggle = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (detail?.status === 'ready') return;
    setDetail({ status: 'loading' });
    try {
      const loaded = await getApiClient().operations.getMyRiderPayout({
        path: { id: payout.id },
      });
      setDetail({ status: 'ready', detail: loaded });
    } catch (error) {
      setDetail({ status: 'error', message: renderApiError(error, locale).message });
    }
  };

  return (
    <View style={styles.historyRow}>
      <View style={styles.rowHeader}>
        <Text style={styles.rowTitle}>
          {t(`console.admin.payouts.type.${payout.type}`)}
          {' · '}
          {remittance ? money(absoluteMoney(payout.amount)) : money(payout.amount)}
        </Text>
        <Badge
          label={t(`console.admin.payouts.status.${payout.status}`)}
          tone={payoutStatusTone(payout.status)}
        />
      </View>
      <Text style={styles.hint}>
        {remittance
          ? t('mobile.riderMoneyRemittanceHint')
          : t(`mobile.riderMoneyStatusHint.${payout.status}`)}
      </Text>
      <Text style={styles.hint}>
        {t('console.admin.payouts.requestedAt', {
          time: formatOrderDate(payout.requestedAt, locale),
        })}
        {payout.processedAt !== null
          ? ` · ${t('mobile.riderMoneyProcessedAt', {
              time: formatOrderDate(payout.processedAt, locale),
            })}`
          : ''}
      </Text>
      {!remittance ? (
        <Text style={styles.hint}>
          {payout.method === null
            ? ''
            : `${t('mobile.riderMoneyConfirmMethod')}: ${t(
                `console.admin.payouts.method.${payout.method}`,
              )}`}
          {payout.accountRefMasked !== null
            ? ` · ${t('mobile.riderMoneyConfirmAccount')}: ${payout.accountRefMasked}`
            : payout.method === 'cash'
              ? ` · ${t('mobile.riderMoneyConfirmCashAccount')}`
              : ''}
        </Text>
      ) : null}
      {payout.reference !== null ? (
        <Text style={styles.hint}>
          {t('mobile.riderMoneyReference', { reference: payout.reference })}
        </Text>
      ) : null}
      {payout.note !== null ? (
        <Text style={payout.status === 'rejected' ? styles.rejection : styles.hint}>
          {payout.status === 'rejected'
            ? t('mobile.riderMoneyRejectionReason', { reason: payout.note })
            : t('mobile.riderMoneyNote', { note: payout.note })}
        </Text>
      ) : null}
      {!remittance && payout.earningsCount > 0 ? (
        <>
          <Text style={styles.hint}>
            {payout.earningsCount === 1
              ? t('mobile.riderMoneyEarningsBundledOne')
              : t('mobile.riderMoneyEarningsBundled', {
                  count: formatCount(payout.earningsCount, locale),
                })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              expanded ? t('mobile.riderMoneyDetailHide') : t('mobile.riderMoneyDetailShow')
            }
            accessibilityState={{ expanded }}
            onPress={() => void toggle()}
            style={({ pressed }) => [styles.detailButton, pressed && styles.showButtonPressed]}
          >
            <Text style={styles.showButtonText}>
              {expanded ? t('mobile.riderMoneyDetailHide') : t('mobile.riderMoneyDetailShow')}
            </Text>
          </Pressable>
          {expanded && detail?.status === 'loading' ? (
            <Text style={styles.hint}>{t('common.loading')}</Text>
          ) : null}
          {expanded && detail?.status === 'error' ? (
            <Text style={styles.fieldError} accessibilityRole="alert">
              {t('mobile.riderMoneyDetailError')} {detail.message}
            </Text>
          ) : null}
          {expanded && detail?.status === 'ready'
            ? detail.detail.earnings.map((earning) => (
                <MoneyRow
                  key={earning.id}
                  label={`${t('mobile.riderOrderNumber', {
                    number: formatOrderNumber(earning.orderNumber, locale),
                  })} · ${t(`console.admin.payouts.earningStatus.${earning.status}`)}`}
                  value={money(earning.totalAmount)}
                />
              ))
            : null}
        </>
      ) : null}
    </View>
  );
}

export function RiderPayoutHistory({ payouts }: { payouts: RiderPayout[] }) {
  return (
    <View style={styles.groups}>
      {payouts.map((payout) => (
        <PayoutRow key={payout.id} payout={payout} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 16, lineHeight: 23, color: theme.ink },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  subTitle: { fontSize: 16, fontWeight: '700', color: theme.ink },
  rows: { gap: 6 },
  options: { gap: 8 },
  netLabel: { fontSize: 15, fontWeight: '600', color: theme.muted },
  netAmount: { fontSize: 34, fontWeight: '800', color: theme.primary },
  netAmountNegative: { color: theme.danger },
  codAmount: { fontSize: 30, fontWeight: '800', color: theme.orangeText },
  field: { gap: 6 },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  fieldError: { fontSize: 14, lineHeight: 20, color: theme.danger },
  accountRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  accountInput: {
    flex: 1,
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 16,
    color: theme.ink,
    backgroundColor: theme.card,
  },
  showButton: {
    minHeight: TOUCH_TARGET,
    minWidth: 72,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.primary,
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  showButtonPressed: { opacity: 0.7 },
  showButtonText: { fontSize: 15, fontWeight: '700', color: theme.primary },
  groups: { gap: 14 },
  group: { gap: 10 },
  dayTotal: { fontSize: 14, fontWeight: '600', color: theme.muted },
  historyRow: {
    gap: 6,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 16,
    backgroundColor: theme.card,
    ...cardShadow,
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  rowTitle: { fontSize: 16, fontWeight: '800', color: theme.ink, flexShrink: 1 },
  rejection: { fontSize: 14, lineHeight: 20, color: theme.danger },
  detailButton: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 4,
  },
});
