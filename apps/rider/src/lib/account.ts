import type { ApiSchema } from '@etarkari/shared/api-types';
import {
  hasNotificationTemplate,
  localizeDigits,
  renderNotification,
  toAsciiDigits,
} from '@etarkari/shared/i18n';
import type { Address } from './checkout';
import { formatCardMoney, isUuid, moneyToPaisa, paisaToMoney } from './discovery';
import type { Locale } from './i18n';
import { formatOrderDate } from './orders';

/**
 * Customer account logic (T10.05): the pure decisions behind the
 * account hub — profile form judgement, phone masking, address
 * list merging, wallet ledger/topup judgement, and the
 * notification inbox + push deep-link routing — kept out of
 * components so they are unit-testable without a device. The
 * mobile counterpart of web's T8.07 `lib/account.ts`, same rules;
 * where the surfaces differ (expo-router hrefs, push payloads
 * carrying no template type) the difference is recorded inline.
 *
 * Money stays decimal strings (BigInt paisa via `lib/discovery`);
 * figures shown are always the server's. Wallet top-up initiation
 * answers fail-loud 501 while providers are disabled, so the UI
 * renders the
 * methods disabled and this module only pins the amount rules.
 * Account deletion: the rider danger zone mirrors the customer
 * flow against `DELETE /me`, but the API currently admits only
 * the customer role there (403 for riders) — the UI renders the
 * support-contact message for that case until the API admits
 * riders (see components/account-ui.tsx).
 */
export type Profile = ApiSchema<'ProfileResponse'>;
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
 * (`+977********678`, last three visible). `GET /me` returns the
 * caller's full number, but the account screen is exactly the one
 * someone might shoulder-surf or screenshot, and the number is
 * read-only here anyway — nothing needs the full digits. The full
 * number is never logged.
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

/**
 * The list order the API promises — default first, then most
 * recently created — re-applied after a local upsert so the screen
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
 * Initiation answers 501 `NOT_IMPLEMENTED` while disabled —
 * the UI renders the methods disabled coming-soon and never calls
 * it; this judgement pins the amount rules now so the enabled
 * form later is checked against the same contract, not invented.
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

// ---- notifications: text, badge, grouping ------------------------------------------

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

/** Unread rows in a loaded page (the inbox's local truth beside the badge). */
export function unreadInPage(items: readonly NotificationItem[]): number {
  return items.filter((item) => item.readAt === null).length;
}

/** Badge text: exact to 99, then `99+`; digits localised. Null hides the badge. */
export function badgeLabel(count: number | null, locale: Locale): string | null {
  if (count === null || count <= 0) return null;
  const text = count > 99 ? '99+' : String(count);
  return localizeDigits(text, locale === 'ne');
}

/** Unread-badge poll cadence; foreground refresh covers the gaps. */
export const NOTIFICATION_POLL_MS = 60_000;

export type NotificationGroupKey = 'today' | 'yesterday' | 'earlier';

export interface NotificationGroup {
  key: NotificationGroupKey;
  items: NotificationItem[];
}

const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;

/** Nepal calendar-day index for an instant (Asia/Kathmandu is UTC+5:45, no DST). */
function nepalDayIndex(epochMs: number): number {
  return Math.floor((epochMs + NEPAL_OFFSET_MS) / 86_400_000);
}

/**
 * Groups the inbox under Today / Yesterday / Earlier by Nepal
 * calendar day, preserving the API's newest-first order inside
 * and across groups (groups are emitted in first-seen order, so a
 * page boundary never re-sorts rows). A malformed timestamp lands
 * in Earlier rather than crashing the list.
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

// ---- notifications: deep-link routing ----------------------------------------------

/**
 * Where a notification tap lands. `href` is an expo-router path in
 * the customer group; `fallback` marks the safe home landing for a
 * payload nothing recognised — the inbox then only marks the row
 * read instead of yanking the customer home, while a push tap
 * (the app was opened by it) navigates there.
 */
export type NotificationRoute =
  | { kind: 'order'; orderId: string; href: string; fallback: false }
  | { kind: 'wallet'; href: string; fallback: false }
  | { kind: 'product'; productId: string; href: string; fallback: false }
  | { kind: 'offer'; offerId: string; href: string; fallback: false }
  | { kind: 'store'; storeId: string; href: string; fallback: false }
  | { kind: 'home'; href: string; fallback: boolean };

export const CUSTOMER_HOME_HREF = '/(customer)/(tabs)';
export const CUSTOMER_WALLET_HREF = '/(customer)/wallet';
export const RIDER_HOME_HREF = '/(rider)/(tabs)';

/**
 * Template keys whose landing is the order detail (the Phase 7
 * catalog's customer order lifecycle + returns). The `data`
 * payload must still carry a UUID order id — a known type with a
 * missing/malformed id falls back home, never to a guessed order.
 */
export const ORDER_NOTIFICATION_TYPES: ReadonlySet<string> = new Set([
  'orderPlaced',
  'orderAccepted',
  'orderPreparing',
  'orderReady',
  'riderAssigned',
  'orderPickedUp',
  'orderDelivered',
  'orderRejected',
  'orderCancelled',
  'orderWeightAdjusted',
  'returnRequested',
  'returnApproved',
  'returnRejected',
  'returnCompleted',
]);

/**
 * Template keys whose landing is the wallet: money moving is the
 * news, even though a refund payload also carries its order id
 * (the ledger row links back to the order from there).
 */
export const WALLET_NOTIFICATION_TYPES: ReadonlySet<string> = new Set([
  'refundProcessed',
  'refundFailed',
  'payoutProcessed',
  'payoutRejected',
]);

export interface NotificationRouteInput {
  /** Template key (`type`/`templateKey`); absent on push payloads. */
  type?: string | null;
  /** Deep-link ids only (server allowlist: entity/order/store/…). */
  data?: Readonly<Record<string, unknown>> | null;
  /** Signed-in role; only customers have order/wallet screens. */
  role?: string | null;
}

function stringId(data: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = data[key];
  return typeof value === 'string' && isUuid(value) ? value : null;
}

/** `orderId`, or `entityId` when the entity is an order (both spellings ship). */
function entityId(
  data: Readonly<Record<string, unknown>>,
  idKey: string,
  entityType: string,
): string | null {
  const direct = stringId(data, idKey);
  if (direct !== null) return direct;
  return data.entityType === entityType ? stringId(data, 'entityId') : null;
}

/**
 * The routing decision shared by the inbox tap and the push tap.
 *
 * - A known wallet type lands on the wallet; a known order type
 *   lands on its order detail (UUID-checked).
 * - Push payloads carry no type (the Phase 7 dispatcher sends
 *   `data` ids only), and unknown/future types must not strand
 *   the tap: both route from `data` — order first (an order event
 *   also carries its store), then product, offer, store; a
 *   refund/payout entity lands on the wallet.
 * - Anything else is the safe home fallback. Payload data can
 *   never mint an arbitrary path: every id is UUID-checked and
 *   every href is built here.
 * - Riders have no customer screens (their offer/earnings screens
 *   are T10.07/T10.08): every rider tap lands on the rider home
 *   for now, which is also where a cold-start tap waits out login.
 */
export function notificationRoute(input: NotificationRouteInput): NotificationRoute {
  if (input.role === 'rider') {
    return { kind: 'home', href: RIDER_HOME_HREF, fallback: true };
  }
  const data = input.data ?? {};
  const type = input.type ?? null;

  if (type !== null && WALLET_NOTIFICATION_TYPES.has(type)) {
    return { kind: 'wallet', href: CUSTOMER_WALLET_HREF, fallback: false };
  }

  const orderId = entityId(data, 'orderId', 'order');
  if (type !== null && ORDER_NOTIFICATION_TYPES.has(type)) {
    if (orderId !== null) {
      return { kind: 'order', orderId, href: `/(customer)/order/${orderId}`, fallback: false };
    }
    return { kind: 'home', href: CUSTOMER_HOME_HREF, fallback: true };
  }

  // No type (push) or an unknown type: route from the ids alone.
  if (orderId !== null) {
    return { kind: 'order', orderId, href: `/(customer)/order/${orderId}`, fallback: false };
  }
  if (data.entityType === 'refund' || data.entityType === 'payout') {
    return { kind: 'wallet', href: CUSTOMER_WALLET_HREF, fallback: false };
  }
  const productId = entityId(data, 'productId', 'product');
  if (productId !== null) {
    return {
      kind: 'product',
      productId,
      href: `/(customer)/product/${productId}`,
      fallback: false,
    };
  }
  const offerId = entityId(data, 'offerId', 'offer');
  if (offerId !== null) {
    return { kind: 'offer', offerId, href: `/(customer)/offer/${offerId}`, fallback: false };
  }
  const storeId = entityId(data, 'storeId', 'store');
  if (storeId !== null) {
    return { kind: 'store', storeId, href: `/(customer)/store/${storeId}`, fallback: false };
  }
  return { kind: 'home', href: CUSTOMER_HOME_HREF, fallback: true };
}

/** Route for an inbox row (type + data both present). */
export function inboxNotificationRoute(
  item: NotificationItem,
  role?: string | null,
): NotificationRoute {
  return notificationRoute({ type: item.templateKey ?? item.type, data: item.data, role });
}

// ---- push response parsing -----------------------------------------------------------

export interface PushTap {
  /** OS notification identifier, for cold-start/listener dedupe. */
  identifier: string | null;
  /** The `data` record the dispatcher sent (ids only). */
  data: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Extracts the tap from an expo-notifications response
 * (`response.notification.request.content.data` — the record the
 * Phase 7 dispatcher sent as push `data`). Anything malformed
 * answers null: a tap we cannot read routes nowhere, never to a
 * guessed screen. Values are passed through untouched; the
 * routing decision UUID-checks every id it uses.
 */
export function parsePushTap(response: unknown): PushTap | null {
  const root = asRecord(response);
  const notification = asRecord(root?.notification);
  const request = asRecord(notification?.request);
  const content = asRecord(request?.content);
  if (content === null) return null;
  const data = asRecord(content.data) ?? {};
  const identifier =
    typeof request?.identifier === 'string' && request.identifier !== ''
      ? request.identifier
      : null;
  return { identifier, data };
}

/**
 * Cold-start + listener dedupe: expo-notifications can deliver the
 * same response through `getLastNotificationResponseAsync` and
 * the response listener; handling both would push the order
 * screen twice. A tap with no identifier is handled once per
 * gate (the gate is reset when the session ends).
 */
export class NotificationTapGate {
  private readonly seen = new Set<string>();

  /** True the first time an identifier is presented. */
  claim(identifier: string | null): boolean {
    const key = identifier ?? '(no-identifier)';
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }

  reset(): void {
    this.seen.clear();
  }
}

/** Inbox/wallet instants, Nepal time (same rule as orders). */
export function formatAccountDate(iso: string, locale: Locale): string {
  return formatOrderDate(iso, locale);
}

// ---- support: report an order issue --------------------------------------------------

export type ReportCategory = ApiSchema<'ReportOrderIssueBody'>['category'];

/** The API's issue categories; labels are `support.issueCategory.*`. */
export const REPORT_CATEGORIES: readonly ReportCategory[] = [
  'missing_items',
  'quality',
  'late_delivery',
  'rider_behaviour',
  'payment',
  'other',
];

/**
 * Judges the report description against the API's rule (trimmed,
 * 1–1000 characters); null when it cannot be sent. The text is
 * the customer's words for support — never logged client-side.
 */
export function judgeReportDescription(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 1000 ? trimmed : null;
}
