import type { ApiSchema } from '@etarkari/shared/api-types';
import {
  hasNotificationTemplate,
  localizeDigits,
  renderNotification,
  toAsciiDigits,
} from '@etarkari/shared/i18n';
import { isUuidSegment, moneyToPaisa, paisaToMoney } from './catalog';
import type { Address, AddressFormValues } from './checkout';
import { formatCardMoney } from './discovery';
import { localePath, type Locale } from './i18n';
import { formatOrderDate } from './orders';

/**
 * Account logic (T8.07): the pure decisions behind the account hub —
 * profile form judgement, phone masking, address list merging,
 * favorite availability, wallet ledger/topup judgement, and the
 * notification inbox (re-render, deep links, badge) — kept out of
 * components so they are unit-testable without a DOM.
 *
 * Money stays decimal strings (BigInt paisa via `lib/catalog`);
 * figures shown are always the server's. The wallet top-up is a
 * disabled until merchant credentials land (501
 * `NOT_IMPLEMENTED`, nothing recorded; client handoff is a
 * follow-up), so
 * this module judges the amount honestly and never invents a
 * success state.
 */
export type Profile = ApiSchema<'ProfileResponse'>;
export type FavoriteItem = ApiSchema<'FavoriteItem'>;
export type Wallet = ApiSchema<'WalletResponse'>;
export type WalletLedgerEntry = ApiSchema<'WalletLedgerEntry'>;
export type WalletReason = WalletLedgerEntry['reason'];
export type NotificationItem = ApiSchema<'NotificationItem'>;

export const WALLET_REASONS: readonly WalletReason[] = [
  'topup',
  'order_payment',
  'refund',
  'store_credit',
  'payout',
  'adjustment',
];

// ---- profile ------------------------------------------------------------------

/**
 * Phone as shown on the profile: masked like the auth responses
 * (`+977********678`, last three visible). The profile API returns
 * the caller's full number, but the account page is exactly the
 * screen someone might shoulder-surf or screenshot, and the number
 * is read-only here anyway — nothing needs the full digits.
 */
export function maskPhone(phone: string): string {
  // Already masked (the sign-in response shape): keep it as-is.
  if (phone.includes('*')) return phone;
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length < 4) return '***';
  const last = digits.slice(-3);
  // Same shape as the API's maskPhone for a Nepali number.
  if (digits.startsWith('977') && digits.length === 13) return `+977********${last}`;
  return `***${last}`;
}

export interface ProfileFormValues {
  fullName: string;
  email: string;
  preferredLanguage: Locale;
}

export type ProfileFieldError = 'fullName' | 'email';

export interface ProfileJudgement {
  errors: ProfileFieldError[];
  /** The PATCH body with only changed fields; null when invalid or unchanged. */
  body: ApiSchema<'UpdateProfileBody'> | null;
  unchanged: boolean;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Judges the profile form against the API's rules (name 2–100,
 * email optional ≤254 and stored lowercased, blank email clears
 * it) and diffs against the current profile: only changed fields
 * are sent, so re-saving an untouched email never clears its
 * verification and an unchanged form sends nothing at all.
 */
export function judgeProfileForm(values: ProfileFormValues, current: Profile): ProfileJudgement {
  const errors: ProfileFieldError[] = [];
  const fullName = values.fullName.trim();
  if (fullName.length < 2 || fullName.length > 100) errors.push('fullName');

  const emailRaw = values.email.trim().toLowerCase();
  const email = emailRaw === '' ? null : emailRaw;
  if (email !== null && (email.length > 254 || !EMAIL_SHAPE.test(email))) errors.push('email');

  if (errors.length > 0) return { errors, body: null, unchanged: false };

  const body: ApiSchema<'UpdateProfileBody'> = {};
  if (fullName !== current.fullName) body.fullName = fullName;
  if (email !== current.email) body.email = email;
  if (values.preferredLanguage !== current.preferredLanguage) {
    body.preferredLanguage = values.preferredLanguage;
  }
  const unchanged = Object.keys(body).length === 0;
  return { errors, body: unchanged ? null : body, unchanged };
}

// ---- addresses ------------------------------------------------------------------

/** Form values for editing a saved address (the checkout form, reused). */
export function addressFormValuesFrom(address: Address): AddressFormValues {
  return {
    label: address.label ?? '',
    recipientName: address.recipientName ?? '',
    recipientPhone: address.recipientPhone ?? '',
    addressText: address.addressText,
    landmark: address.landmark ?? '',
    municipality: address.municipality ?? '',
    district: address.district ?? '',
    tole: address.tole ?? '',
    wardNo: address.wardNo === null ? '' : String(address.wardNo),
    latitude: String(address.latitude),
    longitude: String(address.longitude),
    isDefault: address.isDefault,
  };
}

/**
 * The list order the API promises — default first, then most
 * recently created — re-applied after a local upsert so the page
 * never disagrees with a refetch.
 */
export function sortAddresses(addresses: readonly Address[]): Address[] {
  return [...addresses].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/**
 * Merges a created/updated address into the list. Making one the
 * default demotes the previous default locally (the API did it
 * atomically); un-defaulting is left to a refetch because the API
 * promotes another address and the client must not guess which.
 */
export function upsertAddress(addresses: readonly Address[], next: Address): Address[] {
  const rest = addresses
    .filter((address) => address.id !== next.id)
    .map((address) =>
      next.isDefault && address.isDefault ? { ...address, isDefault: false } : address,
    );
  return sortAddresses([...rest, next]);
}

/** The API caps saved addresses at 10 (409 `ADDRESS_LIMIT_REACHED`). */
export const ADDRESS_LIMIT = 10;

export function canAddAddress(addresses: readonly Address[]): boolean {
  return addresses.length < ADDRESS_LIMIT;
}

// ---- favorites ------------------------------------------------------------------

export type FavoriteAvailability = 'available' | 'out-of-stock' | 'unavailable';

/**
 * A favorite's orderable state. The API drops non-live products
 * from the list entirely (the save is kept server-side), so what
 * remains is: no active variant at all (`unavailable`), variants
 * but nothing orderable right now (`out-of-stock`), or orderable.
 * Add-to-cart re-reads the product for its quantity rules — the
 * favorite's `bestVariant` carries price/stock, not min/step.
 */
export function favoriteAvailability(item: FavoriteItem): FavoriteAvailability {
  if (item.bestVariant === null || item.minVariantPrice === null) return 'unavailable';
  return item.inStock ? 'available' : 'out-of-stock';
}

/** Appends a keyset page, dropping rows a concurrent save already surfaced. */
export function mergeFavoritesPage(
  current: readonly FavoriteItem[],
  page: readonly FavoriteItem[],
): FavoriteItem[] {
  const seen = new Set(current.map((item) => item.productId));
  return [...current, ...page.filter((item) => !seen.has(item.productId))];
}

// ---- wallet -----------------------------------------------------------------------

/** True for a credit (positive) ledger amount; zero reads as neither. */
export function ledgerDirection(amount: string): 'credit' | 'debit' | 'zero' {
  const paisa = moneyToPaisa(amount.replace(/^-/, ''));
  if (paisa === null || paisa === 0n) return 'zero';
  return amount.trim().startsWith('-') ? 'debit' : 'credit';
}

/** Signed ledger amount for display (`+Rs 100` / `-Rs 30`), digits localised. */
export function formatLedgerAmount(amount: string, locale: Locale): string {
  const direction = ledgerDirection(amount);
  const absolute = amount.trim().replace(/^[+-]/, '');
  const formatted = formatCardMoney(absolute, locale);
  if (direction === 'credit') return `+${formatted}`;
  if (direction === 'debit') return `-${formatted}`;
  return formatted;
}

/** Appends a keyset ledger page, deduped by entry id. */
export function mergeLedgerPage(
  current: readonly WalletLedgerEntry[],
  page: readonly WalletLedgerEntry[],
): WalletLedgerEntry[] {
  const seen = new Set(current.map((entry) => entry.id));
  return [...current, ...page.filter((entry) => !seen.has(entry.id))];
}

export type TopupMethod = 'esewa' | 'khalti';

export interface TopupJudgement {
  /** Canonical amount string (`500.00`) when valid, else null. */
  amount: string | null;
  error: 'invalid' | 'range' | null;
}

export const TOPUP_MIN_PAISA = 1000n; // Rs 10.00
export const TOPUP_MAX_PAISA = 10_000_000n; // Rs 100,000.00

/**
 * Judges a top-up amount against the API's contract (decimal
 * string, Rs 10–100,000 per top-up; Devanagari digits accepted).
 * Initiation answers 501 while the provider is disabled — the UI
 * renders the methods disabled coming-soon, and this judgement is
 * what a future enabled form (or a surfaced 501) is checked
 * against, so the amount rules are pinned now, not invented then.
 */
export function judgeTopupAmount(raw: string): TopupJudgement {
  const normalized = toAsciiDigits(raw).trim().replace(/,/g, '');
  if (normalized === '') return { amount: null, error: 'invalid' };
  const paisa = moneyToPaisa(normalized);
  if (paisa === null) return { amount: null, error: 'invalid' };
  if (paisa < TOPUP_MIN_PAISA || paisa > TOPUP_MAX_PAISA) return { amount: null, error: 'range' };
  return { amount: paisaToMoney(paisa), error: null };
}

/** Whether an initiation failure is the provider stub (501), vs a real error. */
export function isTopupStubError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as Record<string, unknown>;
  return candidate.code === 'NOT_IMPLEMENTED' || candidate.status === 501;
}

// ---- notifications ------------------------------------------------------------------

/**
 * Title/body in the *current* locale: re-rendered from
 * `templateKey + params` when the template is known (the API
 * stores both for exactly this), else the snapshot rendered in
 * the recipient's language at enqueue. A re-render whose params
 * are missing would leak `{placeholder}` text, so that falls
 * back to the snapshot too.
 */
export function notificationText(
  item: NotificationItem,
  locale: Locale,
): { title: string; body: string | null } {
  if (item.templateKey !== null && hasNotificationTemplate(item.templateKey)) {
    const rendered = renderNotification(item.templateKey, item.params, locale);
    if (!rendered.title.includes('{') && !rendered.body.includes('{')) {
      return { title: rendered.title, body: rendered.body };
    }
  }
  return { title: item.title, body: item.body };
}

/**
 * Deep link from the `data` payload (ids only, allowlisted
 * server-side). Priority matters: an order event also carries
 * `storeId`, and the order is where the customer wants to land.
 * Every id is UUID-checked before it becomes an href — payload
 * data must never mint an arbitrary path.
 */
export function notificationHref(item: NotificationItem, locale: Locale): string | null {
  const data = item.data;
  const orderId = data.orderId ?? (data.entityType === 'order' ? data.entityId : undefined);
  if (orderId !== undefined && isUuidSegment(orderId)) {
    return localePath(locale, `/orders/${orderId}`);
  }
  const productId = data.productId ?? (data.entityType === 'product' ? data.entityId : undefined);
  if (productId !== undefined && isUuidSegment(productId)) {
    return localePath(locale, `/products/${productId}`);
  }
  const offerId = data.offerId ?? (data.entityType === 'offer' ? data.entityId : undefined);
  if (offerId !== undefined && isUuidSegment(offerId)) {
    return localePath(locale, `/offers/${offerId}`);
  }
  const storeId = data.storeId ?? (data.entityType === 'store' ? data.entityId : undefined);
  if (storeId !== undefined && isUuidSegment(storeId)) {
    // The store route accepts a UUID and redirects to the slug (T8.04).
    return localePath(locale, `/stores/${storeId}`);
  }
  return null;
}

/** Appends a keyset inbox page, deduped by notification id. */
export function mergeNotificationsPage(
  current: readonly NotificationItem[],
  page: readonly NotificationItem[],
): NotificationItem[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...page.filter((item) => !seen.has(item.id))];
}

/** Unread count after marking one read (never below zero). */
export function unreadAfterMarkRead(count: number | null, wasUnread: boolean): number | null {
  if (count === null) return null;
  return wasUnread ? Math.max(0, count - 1) : count;
}

/** Badge text: exact to 99, then `99+`; digits localised. Null hides the badge. */
export function badgeLabel(count: number | null, locale: Locale): string | null {
  if (count === null || count <= 0) return null;
  const text = count > 99 ? '99+' : String(count);
  return localizeDigits(text, locale === 'ne');
}

/** Header badge poll cadence; focus/visibility refresh covers the gaps. */
export const NOTIFICATION_POLL_MS = 60_000;

/** Polling runs only for a signed-in customer in a visible tab. */
export function shouldPollNotifications(status: string, visibility: string): boolean {
  return status === 'authenticated' && visibility === 'visible';
}

/** Inbox/wallet/favorite instants, Nepal time (same rule as orders). */
export function formatAccountDate(iso: string, locale: Locale): string {
  return formatOrderDate(iso, locale);
}

export type NotificationGroupKey = 'today' | 'yesterday' | 'earlier';

export interface NotificationGroup {
  key: NotificationGroupKey;
  items: NotificationItem[];
}

const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;

function nepalDayIndex(epochMs: number): number {
  return Math.floor((epochMs + NEPAL_OFFSET_MS) / 86_400_000);
}

/**
 * Groups the inbox under Today / Yesterday / Earlier by Nepal
 * calendar day (mobile parity), preserving newest-first order.
 * A malformed timestamp lands in Earlier.
 */
export function groupNotifications(
  items: readonly NotificationItem[],
  nowMs: number,
): NotificationGroup[] {
  const today = nepalDayIndex(nowMs);
  const groups: NotificationGroup[] = [];
  const byKey = new Map<NotificationGroupKey, NotificationGroup>();
  for (const item of items) {
    const at = Date.parse(item.createdAt);
    const day = Number.isNaN(at) ? null : nepalDayIndex(at);
    const key: NotificationGroupKey =
      day === today ? 'today' : day === today - 1 ? 'yesterday' : 'earlier';
    let group = byKey.get(key);
    if (group === undefined) {
      group = { key, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}
