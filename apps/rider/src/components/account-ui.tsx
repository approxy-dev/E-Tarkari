import { localizeDigits } from '@etarkari/shared/i18n';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import {
  formatAccountDate,
  formatLedgerAmount,
  ledgerDirection,
  notificationText,
  type NotificationItem,
  type WalletLedgerEntry,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { addressSummary, type Address } from '../lib/checkout';
import { formatCardMoney } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import { theme, TOUCH_TARGET } from '../lib/theme';
import { Badge } from './discovery-ui';
import { CheckRow } from './checkout-ui';
import { ErrorBanner, InfoBanner, SecondaryButton } from './ui';

/**
 * Account building blocks (T10.05): hub navigation rows, the
 * address card, wallet ledger row, notification row and the
 * account-deletion danger zone — the mobile counterpart of web
 * T8.07's account components. Brand palette, ≥48dp targets, a11y
 * labels/roles/state on every control; money is decimal strings
 * formatted by the shared formatter, figures always the server's.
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
 * Rider account deletion danger zone, mirroring the customer flow:
 * rider consequences first, then an explicit acknowledge checkbox
 * before the destructive button arms, calling `DELETE /me`. On
 * success the local session is dropped (no logout call — the
 * server session is already gone) and the role guard lands on
 * login. NOTE (checked 2026-12-26): the API currently restricts
 * `DELETE /me` to the customer role, so a rider call answers 403;
 * that renders the honest support-contact message below instead
 * of a generic permission error, and this flow starts working
 * unchanged once the API admits riders.
 */
export function DangerZone() {
  const { t, locale, clearSessionAfterDeletion } = useApp();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);

  const consequences = [
    t('mobile.riderDangerConsequenceProfile'),
    t('mobile.riderDangerConsequenceWork'),
    t('mobile.riderDangerConsequenceRecords'),
    t('mobile.riderDangerConsequenceRejoin'),
  ];

  const deleteAccount = async () => {
    if (!acknowledged || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await getApiClient().operations.deleteAccount();
      setDeleted(true);
      await clearSessionAfterDeletion();
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      setError(
        rendered.code === 'FORBIDDEN' ? t('mobile.riderDangerUnavailable') : rendered.message,
      );
      setDeleting(false);
    }
  };

  if (deleted) return <InfoBanner message={t('web.account.danger.deleted')} />;

  return (
    <View style={styles.dangerZone}>
      <Text style={styles.dangerTitle} accessibilityRole="header">
        {t('web.account.danger.title')}
      </Text>
      <Text style={styles.cardLine}>{t('mobile.riderDangerDescription')}</Text>
      {consequences.map((line) => (
        <Text key={line} style={styles.cardMuted}>
          {'• '}
          {line}
        </Text>
      ))}
      {!open ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('web.account.danger.start')}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.dangerButton, pressed && styles.dangerButtonPressed]}
        >
          <Text style={styles.dangerButtonText}>{t('web.account.danger.start')}</Text>
        </Pressable>
      ) : (
        <View style={styles.dangerConfirm}>
          <Text style={styles.cardLineStrong}>{t('web.account.danger.confirmTitle')}</Text>
          <CheckRow
            label={t('web.account.danger.acknowledge')}
            checked={acknowledged}
            disabled={deleting}
            onPress={() => setAcknowledged(!acknowledged)}
          />
          {error !== null ? <ErrorBanner message={error} /> : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.account.danger.confirmButton')}
            accessibilityState={{ disabled: !acknowledged || deleting, busy: deleting }}
            disabled={!acknowledged || deleting}
            onPress={() => void deleteAccount()}
            style={({ pressed }) => [
              styles.dangerFilled,
              (!acknowledged || deleting) && styles.disabled,
              pressed && acknowledged && !deleting && styles.dangerFilledPressed,
            ]}
          >
            <Text style={styles.dangerFilledText}>
              {deleting ? t('web.account.danger.deleting') : t('web.account.danger.confirmButton')}
            </Text>
          </Pressable>
          <SecondaryButton
            label={t('common.cancel')}
            disabled={deleting}
            onPress={() => {
              setOpen(false);
              setAcknowledged(false);
              setError(null);
            }}
          />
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
  dangerZone: {
    backgroundColor: '#FDECEA',
    borderColor: theme.danger,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  dangerTitle: { fontSize: 18, fontWeight: '700', color: theme.danger },
  dangerConfirm: { gap: 12, marginTop: 4 },
  dangerFilled: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    backgroundColor: theme.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  dangerFilledPressed: { opacity: 0.85 },
  dangerFilledText: { color: theme.onPrimary, fontSize: 17, fontWeight: '600' },
});
