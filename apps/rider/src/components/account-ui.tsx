import { localizeDigits } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './text';
import {
  formatAccountDate,
  formatLedgerAmount,
  ledgerDirection,
  notificationText,
  type NotificationItem,
  type WalletLedgerEntry,
} from '../lib/account';
import { useApp } from '../lib/app-provider';
import { useConnectivity } from '../lib/connectivity-provider';
import {
  cancelDeletionRequest,
  canRequestDeletion,
  deletionRequestPhase,
  fetchMyDeletionRequest,
  requestAccountDeletion,
  type RiderDeletionRequest,
} from '../lib/deletion-request';
import { serverActionBlocked } from '../lib/offline';
import { addressSummary, type Address } from '../lib/checkout';
import { formatCardMoney } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { Badge } from './discovery-ui';
import { ErrorBanner, InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * Account building blocks (T10.05): hub navigation rows, the
 * address card, wallet ledger row, notification row and the
 * rider account-deletion REQUEST card (Boss policy: riders
 * cannot self-delete; an admin reviews and deletes). Brand
 * palette, ≥48dp targets, a11y labels/roles/state on every
 * control; money is decimal strings formatted by the shared
 * formatter, figures always the server's.
 */

/** One hub/settings navigation row; the whole row is the target. */
export function AccountNavRow({
  title,
  description,
  badge,
  onPress,
}: {
  title: string;
  description: string;
  /** Unread-style count badge text, already localised; null hides it. */
  badge?: string | null;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${title}. ${description}. ${badge}` : `${title}. ${description}`}
      onPress={onPress}
      style={({ pressed }) => [styles.navRow, pressed && styles.navRowPressed]}
    >
      <View style={styles.navBody}>
        <View style={styles.navTitleRow}>
          <Text style={styles.navTitle}>{title}</Text>
          {badge ? (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText} maxFontSizeMultiplier={1.3}>
                {badge}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.navDescription}>{description}</Text>
      </View>
      <Text style={styles.chevron} accessibilityElementsHidden maxFontSizeMultiplier={1.2}>
        ›
      </Text>
    </Pressable>
  );
}

/** Saved-address card with edit / make-default / delete actions. */
export function AddressCard({
  address,
  busy,
  onEdit,
  onMakeDefault,
  onDelete,
}: {
  address: Address;
  busy: boolean;
  onEdit: (address: Address) => void;
  onMakeDefault: (address: Address) => void;
  onDelete: (address: Address) => void;
}) {
  const { t, locale } = useApp();
  const name =
    address.label !== null && address.label.trim() !== ''
      ? address.label
      : t('web.account.addresses.unnamed');
  const recipient = [address.recipientName, address.recipientPhone]
    .filter((part): part is string => part !== null && part !== '')
    .map((part) => localizeDigits(part, locale === 'ne'))
    .join(' · ');
  return (
    <View style={styles.card}>
      <View style={styles.cardTitleRow}>
        <Text style={styles.cardTitle} accessibilityRole="header">
          {name}
        </Text>
        {address.isDefault ? (
          <Badge label={t('web.account.addresses.defaultBadge')} tone="green" />
        ) : null}
      </View>
      <Text style={styles.cardLine}>{addressSummary(address)}</Text>
      {address.landmark !== null ? <Text style={styles.cardMuted}>{address.landmark}</Text> : null}
      {recipient !== '' ? (
        <Text style={styles.cardMuted}>
          {t('web.account.addresses.recipient')}
          {': '}
          {recipient}
        </Text>
      ) : null}
      <View style={styles.actionRow}>
        <View style={styles.action}>
          <SecondaryButton
            label={t('web.account.addresses.editNamed', { name })}
            onPress={() => onEdit(address)}
            disabled={busy}
          />
        </View>
        {!address.isDefault ? (
          <View style={styles.action}>
            <SecondaryButton
              label={t('web.account.addresses.makeDefault')}
              onPress={() => onMakeDefault(address)}
              disabled={busy}
            />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.account.addresses.deleteNamed', { name })}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => onDelete(address)}
          style={({ pressed }) => [
            styles.dangerButton,
            busy && styles.disabled,
            pressed && !busy && styles.dangerButtonPressed,
          ]}
        >
          <Text style={styles.dangerButtonText}>{t('common.delete')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** One wallet ledger row: reason label, signed amount, balance after. */
export function LedgerRow({
  entry,
  onOpenOrder,
}: {
  entry: WalletLedgerEntry;
  onOpenOrder: (orderId: string) => void;
}) {
  const { t, locale } = useApp();
  const direction = ledgerDirection(entry.amount);
  const amount = formatLedgerAmount(entry.amount, locale);
  const reason = t(`web.account.wallet.reason.${entry.reason}`);
  return (
    <View
      style={styles.ledgerRow}
      accessibilityLabel={`${reason}. ${
        direction === 'credit'
          ? t('mobile.walletCredit')
          : direction === 'debit'
            ? t('mobile.walletDebit')
            : ''
      } ${amount}`}
    >
      <View style={styles.ledgerBody}>
        <Text style={styles.cardLineStrong}>{reason}</Text>
        <Text style={styles.cardMuted}>{formatAccountDate(entry.createdAt, locale)}</Text>
        <Text style={styles.cardMuted}>
          {t('web.account.wallet.balanceAfter', {
            amount: formatCardMoney(entry.balanceAfter, locale),
          })}
        </Text>
        {entry.orderId !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.account.wallet.viewOrder')}
            onPress={() => onOpenOrder(entry.orderId as string)}
            style={styles.inlineLink}
          >
            <Text style={styles.inlineLinkText}>{t('web.account.wallet.viewOrder')}</Text>
          </Pressable>
        ) : null}
      </View>
      <Text
        style={[
          styles.ledgerAmount,
          direction === 'credit' && styles.ledgerCredit,
          direction === 'zero' && styles.ledgerZero,
        ]}
      >
        {amount}
      </Text>
    </View>
  );
}

/**
 * One inbox row. Tapping the row opens its deep link (the caller
 * marks it read on open); an explicit Mark read button serves
 * rows with nowhere to go and screen-reader users alike.
 */
export function NotificationRow({
  item,
  marking,
  onOpen,
  onMarkRead,
}: {
  item: NotificationItem;
  marking: boolean;
  onOpen: (item: NotificationItem) => void;
  onMarkRead: (item: NotificationItem) => void;
}) {
  const { t, locale } = useApp();
  const { title, body } = notificationText(item, locale);
  const unread = item.readAt === null;
  return (
    <View style={[styles.card, unread && styles.cardUnread]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('mobile.openNamed', { title })}${
          unread ? `. ${t('web.account.notifications.unread')}` : ''
        }`}
        onPress={() => onOpen(item)}
        style={({ pressed }) => [styles.notificationMain, pressed && styles.navRowPressed]}
      >
        <View style={styles.cardTitleRow}>
          <Text style={[styles.notificationTitle, unread && styles.notificationTitleUnread]}>
            {title}
          </Text>
          {unread ? <Badge label={t('web.account.notifications.unread')} tone="orange" /> : null}
        </View>
        {body !== null && body !== '' ? <Text style={styles.cardLine}>{body}</Text> : null}
        <Text style={styles.cardMuted}>{formatAccountDate(item.createdAt, locale)}</Text>
      </Pressable>
      {unread ? (
        <SecondaryButton
          label={t('web.account.notifications.markRead')}
          onPress={() => onMarkRead(item)}
          busy={marking}
        />
      ) : null}
    </View>
  );
}

/**
 * Rider account-deletion request card (Boss policy, 2026-12-26).
 * There is deliberately NO self-delete action here: the rider
 * sends a request (optional reason), an admin reviews it, and
 * only the admin permanently deletes — blocked while COD cash
 * remains with the rider or the rider is working, when temporary
 * deactivation is the reversible alternative. Faces: no request
 * (explain + request form), pending (status + cancel request),
 * rejected (status + admin note + may request again), approved.
 * Server actions are cleanly blocked while declared offline.
 */
export function RiderDeletionRequestCard() {
  const { t, locale } = useApp();
  const { offline } = useConnectivity();
  const [request, setRequest] = useState<RiderDeletionRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'send' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setRequest(await fetchMyDeletionRequest());
    } catch (caught) {
      setLoadError(renderApiError(caught, locale).message);
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const phase = deletionRequestPhase(request);
  const consequences = [
    t('mobile.riderDeletionConsequenceAdmin'),
    t('mobile.riderDeletionConsequenceBlockers'),
    t('mobile.riderDeletionConsequenceRecords'),
  ];

  const send = async () => {
    if (busy !== null) return;
    if (serverActionBlocked(offline)) {
      setError(t('mobile.offlineActionBlocked'));
      return;
    }
    setBusy('send');
    setError(null);
    setNotice(null);
    try {
      const created = await requestAccountDeletion(reason);
      setRequest(created);
      setFormOpen(false);
      setReason('');
      setNotice(t('mobile.riderDeletionSent'));
      if (created === null) await load();
    } catch (caught) {
      setError(renderApiError(caught, locale).message);
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (busy !== null) return;
    if (serverActionBlocked(offline)) {
      setError(t('mobile.offlineActionBlocked'));
      return;
    }
    setBusy('cancel');
    setError(null);
    setNotice(null);
    try {
      await cancelDeletionRequest();
      setRequest(null);
      setConfirmingCancel(false);
      setNotice(t('mobile.riderDeletionCancelled'));
    } catch (caught) {
      setError(renderApiError(caught, locale).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.deletionCard}>
      <Text style={styles.deletionTitle} accessibilityRole="header">
        {t('mobile.riderDeletionTitle')}
      </Text>
      {notice !== null ? <InfoBanner message={notice} /> : null}
      {loading ? (
        <Text style={styles.cardMuted} accessibilityLiveRegion="polite">
          {t('mobile.riderDeletionLoading')}
        </Text>
      ) : loadError !== null ? (
        <View style={styles.deletionBlock}>
          <ErrorBanner message={loadError} />
          <SecondaryButton label={t('common.retry')} onPress={() => void load()} />
        </View>
      ) : phase === 'pending' && request !== null ? (
        <View style={styles.deletionBlock}>
          <View style={styles.cardTitleRow}>
            <Text style={styles.cardLineStrong}>{t('mobile.riderDeletionPendingTitle')}</Text>
            <Badge label={t('console.riderAdmin.deletionStatus.pending')} tone="orange" />
          </View>
          <Text style={styles.cardLine}>{t('mobile.riderDeletionPendingHelp')}</Text>
          {request.createdAt !== '' ? (
            <Text style={styles.cardMuted}>
              {t('mobile.riderDeletionRequestedOn', {
                date: formatAccountDate(request.createdAt, locale),
              })}
            </Text>
          ) : null}
          {request.reason !== null ? (
            <Text style={styles.cardMuted}>
              {t('mobile.riderDeletionYourReason', { reason: request.reason })}
            </Text>
          ) : null}
          {error !== null ? <ErrorBanner message={error} /> : null}
          {confirmingCancel ? (
            <View style={styles.deletionBlock}>
              <PrimaryButton
                label={
                  busy === 'cancel'
                    ? t('mobile.riderDeletionCancelling')
                    : t('mobile.riderDeletionCancelRequest')
                }
                busy={busy === 'cancel'}
                disabled={busy !== null}
                onPress={() => void cancel()}
              />
              <SecondaryButton
                label={t('common.cancel')}
                disabled={busy !== null}
                onPress={() => setConfirmingCancel(false)}
              />
            </View>
          ) : (
            <SecondaryButton
              label={t('mobile.riderDeletionCancelRequest')}
              onPress={() => setConfirmingCancel(true)}
            />
          )}
        </View>
      ) : phase === 'approved' ? (
        <View style={styles.deletionBlock}>
          <View style={styles.cardTitleRow}>
            <Text style={styles.cardLineStrong}>{t('mobile.riderDeletionApprovedTitle')}</Text>
            <Badge label={t('console.riderAdmin.deletionStatus.approved')} tone="green" />
          </View>
          <Text style={styles.cardLine}>{t('mobile.riderDeletionApprovedHelp')}</Text>
        </View>
      ) : (
        <View style={styles.deletionBlock}>
          {phase === 'rejected' && request !== null ? (
            <View style={styles.deletionBlock}>
              <View style={styles.cardTitleRow}>
                <Text style={styles.cardLineStrong}>{t('mobile.riderDeletionRejectedTitle')}</Text>
                <Badge label={t('console.riderAdmin.deletionStatus.rejected')} tone="orange" />
              </View>
              <Text style={styles.cardLine}>{t('mobile.riderDeletionRejectedHelp')}</Text>
              {request.rejectionReason !== null ? (
                <Text style={styles.cardMuted}>
                  {t('mobile.riderDeletionRejectedReason', { reason: request.rejectionReason })}
                </Text>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.cardLine}>{t('mobile.riderDeletionDescription')}</Text>
          {consequences.map((line) => (
            <Text key={line} style={styles.cardMuted}>
              {'• '}
              {line}
            </Text>
          ))}
          {error !== null ? <ErrorBanner message={error} /> : null}
          {!formOpen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('mobile.riderDeletionStart')}
              disabled={!canRequestDeletion(request)}
              onPress={() => setFormOpen(true)}
              style={({ pressed }) => [styles.dangerButton, pressed && styles.dangerButtonPressed]}
            >
              <Text style={styles.dangerButtonText}>{t('mobile.riderDeletionStart')}</Text>
            </Pressable>
          ) : (
            <View style={styles.deletionBlock}>
              <Text style={styles.cardLineStrong}>{t('mobile.riderDeletionConfirmTitle')}</Text>
              <Text style={styles.cardLine}>{t('mobile.riderDeletionConfirmHelp')}</Text>
              <Text style={styles.fieldLabel}>{t('mobile.riderDeletionReasonLabel')}</Text>
              <TextInput
                value={reason}
                onChangeText={setReason}
                placeholder={t('mobile.riderDeletionReasonPlaceholder')}
                placeholderTextColor={theme.muted}
                accessibilityLabel={t('mobile.riderDeletionReasonLabel')}
                multiline
                maxLength={500}
                editable={busy === null}
                style={styles.reasonInput}
              />
              <PrimaryButton
                label={
                  busy === 'send'
                    ? t('mobile.riderDeletionSending')
                    : t('mobile.riderDeletionConfirmButton')
                }
                busy={busy === 'send'}
                disabled={busy !== null}
                onPress={() => void send()}
              />
              <SecondaryButton
                label={t('common.cancel')}
                disabled={busy !== null}
                onPress={() => {
                  setFormOpen(false);
                  setError(null);
                }}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  navRow: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  navRowPressed: { backgroundColor: theme.cream },
  navBody: { flex: 1, gap: 2 },
  navTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  navTitle: { fontSize: 17, fontWeight: '700', color: theme.ink },
  navDescription: { fontSize: 15, lineHeight: 21, color: theme.muted },
  chevron: { fontSize: 24, color: theme.muted, flexShrink: 0 },
  countBadge: {
    minWidth: 24,
    minHeight: 24,
    borderRadius: 999,
    backgroundColor: theme.orangeSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  countBadgeText: { color: theme.orangeText, fontSize: 13, fontWeight: '700' },
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  cardUnread: { borderColor: theme.fresh, backgroundColor: '#F2F8F0' },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  cardTitle: { fontSize: 18, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.ink },
  cardLineStrong: { fontSize: 16, lineHeight: 23, fontWeight: '600', color: theme.ink },
  cardMuted: { fontSize: 15, lineHeight: 21, color: theme.muted },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  action: { flexGrow: 1 },
  dangerButton: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.danger,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  dangerButtonPressed: { backgroundColor: '#FDECEA' },
  dangerButtonText: { color: theme.danger, fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: theme.border,
  },
  ledgerBody: { flex: 1, gap: 2 },
  ledgerAmount: {
    fontSize: 17,
    fontWeight: '700',
    color: theme.ink,
    flexShrink: 1,
    textAlign: 'right',
  },
  ledgerCredit: { color: theme.primary },
  ledgerZero: { color: theme.muted },
  inlineLink: { minHeight: TOUCH_TARGET, justifyContent: 'center' },
  inlineLinkText: { fontSize: 15, fontWeight: '600', color: theme.primary },
  notificationMain: { gap: 4, borderRadius: 8, paddingVertical: 2 },
  notificationTitle: { fontSize: 16, fontWeight: '600', color: theme.ink, flexShrink: 1 },
  notificationTitleUnread: { fontWeight: '700', color: theme.deep },
  deletionCard: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
    ...cardShadow,
  },
  deletionTitle: { fontSize: 18, fontWeight: '700', color: theme.ink },
  deletionBlock: { gap: 10, marginTop: 4 },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  reasonInput: {
    minHeight: 84,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 12,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 16,
    lineHeight: 22,
    paddingHorizontal: 14,
    paddingVertical: 12,
    textAlignVertical: 'top',
  },
});
