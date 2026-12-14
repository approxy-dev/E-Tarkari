import type { ApiSchema } from '@etarkari/shared/api-types';
import { localizeDigits, toAsciiDigits } from '@etarkari/shared/i18n';
import { milliToQuantity, moneyToPaisa, quantityToMilli } from './discovery';
import type { Locale } from './i18n';

/**
 * Order logic (T10.04): the pure decisions behind the orders tab
 * and order detail — the mobile counterpart of web's T8.06
 * `orders.ts`, with the same rules: status classification, the
 * timeline from status history, ETag polling cadence with
 * background pause, cancel/review/return form judgements mirroring
 * the API, return eligibility, and the photo-upload target.
 *
 * Money and quantities stay decimal strings (BigInt paisa/milli
 * via `discovery.ts`); figures shown are always the server's. The
 * delivery code is deliberately absent: it exists only in the
 * placement 201 (only its HMAC is stored), so no read here can
 * show it and nothing in this module persists it — the
 * confirmation screen shows the in-memory handoff, and order
 * detail explains it cannot be shown again.
 */

export type CustomerOrderSummary = ApiSchema<'OrderSummary'>;
export type OrderDetail = ApiSchema<'OrderDetail'>;
export type OrderDetailItem = ApiSchema<'OrderDetailItem'>;
export type OrderTracking = ApiSchema<'OrderTracking'>;
export type OrderStatus = OrderDetail['status'];
export type ReorderResponse = ApiSchema<'ReorderResponse'>;
export type Review = ApiSchema<'Review'>;
export type ReturnSummary = ApiSchema<'ReturnSummary'>;
export type ReturnDetail = ApiSchema<'ReturnDetail'>;
export type CreateReturnBody = ApiSchema<'CreateReturnBody'>;
export type ReturnReason = CreateReturnBody['reason'];
export type ReturnResolution = CreateReturnBody['resolution'];
export type UploadGrant = ApiSchema<'CreateUploadResponse'>;

/** Lifecycle order, as the API spells the statuses. */
export const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivered',
  'rejected',
  'cancelled',
];

/** The happy path a timeline projects upcoming steps from. */
export const LIFECYCLE: readonly OrderStatus[] = [
  'pending',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'rider_assigned',
  'picked_up',
  'delivered',
];

const TERMINAL: ReadonlySet<OrderStatus> = new Set(['delivered', 'rejected', 'cancelled']);

/** Still moving: polling runs, the timeline has a current step. */
export function isActiveStatus(status: OrderStatus): boolean {
  return !TERMINAL.has(status);
}

/** Customer cancel is admitted from these; later is INVALID_ORDER_STATE. */
export function canCancel(status: OrderStatus): boolean {
  return status === 'pending' || status === 'accepted' || status === 'preparing';
}

// ---- list filter / paging -----------------------------------------------------------

export type OrderFilter = OrderStatus | 'all';

/** Query object for `GET /me/orders`; the keyset cursor is opaque. */
export function buildOrdersQuery(
  filter: OrderFilter,
  cursor: string | null,
  limit = 20,
): { status?: OrderStatus; cursor?: string; limit: number } {
  return {
    ...(filter === 'all' ? {} : { status: filter }),
    ...(cursor === null ? {} : { cursor }),
    limit,
  };
}

/** Appends a keyset page, dropping rows a concurrent insert already surfaced. */
export function mergeOrdersPage(
  current: readonly CustomerOrderSummary[],
  page: readonly CustomerOrderSummary[],
): CustomerOrderSummary[] {
  const seen = new Set(current.map((order) => order.id));
  return [...current, ...page.filter((order) => !seen.has(order.id))];
}

// ---- dates ----------------------------------------------------------------------------

/**
 * Order instants in Nepal time: the customer, the store and the
 * rider share Asia/Kathmandu. Devanagari digits come from the
 * ne-NP locale itself. Hermes ships full ICU on both platforms;
 * a malformed instant renders verbatim rather than crashing.
 */
export function formatOrderDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kathmandu',
    }).format(date);
  } catch {
    return iso;
  }
}

/** Localised count digits (`3` / `३`). */
export function formatCount(count: number, locale: Locale): string {
  return localizeDigits(String(count), locale === 'ne');
}

/** Localised order number digits (the API sends a decimal string). */
export function formatOrderNumber(orderNumber: string, locale: Locale): string {
  return localizeDigits(orderNumber, locale === 'ne');
}

/** Coordinates for pin display: 5dp (~1 m), digits localised. */
export function formatCoordinate(value: number, locale: Locale): string {
  return localizeDigits(value.toFixed(5), locale === 'ne');
}

/**
 * External maps link for a pin the API exposed (rider/store/
 * delivery). Roadmap scope: external link instead of in-app
 * navigation. Google Maps' universal query URL opens the maps
 * app on both platforms; coordinates are formatted, never logged.
 */
export function mapsUrl(latitude: number, longitude: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}

// ---- timeline ---------------------------------------------------------------------------

export interface TimelineStep {
  status: OrderStatus;
  /** When the transition happened; null for projected upcoming steps. */
  at: string | null;
  state: 'done' | 'current' | 'upcoming' | 'terminal';
}

/**
 * The timeline from status history, oldest first as the API sends
 * it — repeats kept (a dropped rider walks the order back to
 * ready, and the history saying so is the truth). The last entry
 * is the current step while active, the terminal step once
 * delivered/rejected/cancelled; upcoming steps are projected
 * along the happy path after the current status.
 */
export function timelineSteps(
  order: Pick<OrderDetail, 'status' | 'statusHistory'>,
): TimelineStep[] {
  const history = [...order.statusHistory].sort((a, b) => a.at.localeCompare(b.at));
  const steps: TimelineStep[] = history.map((entry, index) => ({
    status: entry.toStatus,
    at: entry.at,
    state:
      index < history.length - 1 ? 'done' : isActiveStatus(order.status) ? 'current' : 'terminal',
  }));
  if (steps.length === 0) {
    steps.push({
      status: order.status,
      at: null,
      state: isActiveStatus(order.status) ? 'current' : 'terminal',
    });
  }
  if (isActiveStatus(order.status)) {
    const index = LIFECYCLE.indexOf(order.status);
    for (const status of LIFECYCLE.slice(index + 1)) {
      steps.push({ status, at: null, state: 'upcoming' });
    }
  }
  return steps;
}

// ---- polling (ADR 0022 ETag revalidation) -------------------------------------------------

/**
 * Poll cadence: 10s while a rider is moving (the pin/ETA go stale
 * fastest), 20s earlier in the lifecycle, doubling per consecutive
 * failure to a 2-minute cap. A server Retry-After is a floor,
 * never shortened. Terminal orders never poll.
 */
export function pollDelayMs(input: {
  status: OrderStatus;
  consecutiveFailures: number;
  retryAfterSeconds?: number | null;
}): number | null {
  if (!isActiveStatus(input.status)) return null;
  const base = input.status === 'rider_assigned' || input.status === 'picked_up' ? 10_000 : 20_000;
  const backoff = Math.min(base * 2 ** Math.max(0, input.consecutiveFailures), 120_000);
  const retryAfter = (input.retryAfterSeconds ?? 0) * 1000;
  return Math.max(backoff, retryAfter);
}

/**
 * Polling runs only for an active order while the app is in the
 * foreground (`AppState` 'active'; web's visibility rule). A
 * backgrounded app must not burn battery/data revalidating — the
 * screen polls once immediately on return to foreground.
 */
export function shouldPoll(status: OrderStatus, appState: string): boolean {
  return isActiveStatus(status) && appState === 'active';
}

// ---- cancel ---------------------------------------------------------------------------------

export const CANCEL_REASON_KEYS = [
  'changedMind',
  'orderedByMistake',
  'wrongAddress',
  'tooSlow',
  'other',
] as const;
export type CancelReasonKey = (typeof CANCEL_REASON_KEYS)[number];

/**
 * The reason text sent to the API: the canned choice's localised
 * label (the customer's own words, stored verbatim) or the free
 * text for `other`. Null when nothing usable was given or it
 * exceeds the API's 500-char cap.
 */
export function judgeCancelReason(
  choice: CancelReasonKey | null,
  otherText: string,
  labelFor: (key: CancelReasonKey) => string,
): string | null {
  if (choice === null) return null;
  const reason = (choice === 'other' ? otherText : labelFor(choice)).trim();
  return reason === '' || reason.length > 500 ? null : reason;
}

// ---- review -----------------------------------------------------------------------------------

export interface ReviewJudgement {
  ok: boolean;
  /** Dictionary key under web.orders for the first problem, when not ok. */
  errorKey: 'reviewStoreRequired' | 'reviewCommentTooLong' | null;
  body: { storeRating: number; riderRating: number | null; comment: string | null } | null;
}

function validStars(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 1 && value <= 5;
}

/**
 * Store stars required, rider stars optional, comment
 * trimmed/blank-as-null. The API takes no review photos — rating
 * + text only (checked against `CreateReviewBody`).
 */
export function judgeReview(input: {
  storeRating: number | null;
  riderRating: number | null;
  comment: string;
}): ReviewJudgement {
  if (!validStars(input.storeRating)) {
    return { ok: false, errorKey: 'reviewStoreRequired', body: null };
  }
  if (input.riderRating !== null && !validStars(input.riderRating)) {
    return { ok: false, errorKey: 'reviewStoreRequired', body: null };
  }
  const comment = input.comment.trim();
  if (comment.length > 1000) {
    return { ok: false, errorKey: 'reviewCommentTooLong', body: null };
  }
  return {
    ok: true,
    errorKey: null,
    body: {
      storeRating: input.storeRating,
      riderRating: input.riderRating,
      comment: comment === '' ? null : comment,
    },
  };
}

/** The caller's review of this order from their review list, when it exists. */
export function reviewForOrder(reviews: readonly Review[], orderId: string): Review | null {
  return reviews.find((review) => review.orderId === orderId) ?? null;
}

// ---- returns ------------------------------------------------------------------------------------

export const RETURN_REASONS: readonly ReturnReason[] = [
  'damaged',
  'poor_quality',
  'not_fresh',
  'wrong_item',
  'missing_item',
  'other',
];
export const RETURN_RESOLUTIONS: readonly ReturnResolution[] = [
  'refund',
  'store_credit',
  'replacement',
];

export type ReturnIneligibleReason = 'not_delivered' | 'window_closed' | 'policy' | 'fully_claimed';

export interface ReturnEligibility {
  item: OrderDetailItem;
  /** Claimable quantity left (fulfilled minus prior claims), decimal string. */
  remaining: string;
  /** When this item's claim window closes; null before delivery. */
  windowEndsAt: string | null;
  eligible: boolean;
  ineligibleReason: ReturnIneligibleReason | null;
}

/** Quantities already claimed per order item, from this order's return details. */
export function claimedByItem(returns: readonly ReturnDetail[]): Map<string, bigint> {
  const claimed = new Map<string, bigint>();
  for (const ret of returns) {
    // Rejected/cancelled claims free their quantities — the same
    // exclusion the API's cumulative cap applies.
    if (ret.status === 'rejected' || ret.status === 'cancelled') continue;
    for (const item of ret.items) {
      const milli = quantityToMilli(item.quantity) ?? 0n;
      claimed.set(item.orderItemId, (claimed.get(item.orderItemId) ?? 0n) + milli);
    }
  }
  return claimed;
}

/**
 * Per-item return eligibility mirroring the API's judgement:
 * delivered, inside the item's frozen window (deliveredAt +
 * returnWindowHours), policy-admitted for at least one
 * resolution, and quantity left unclaimed. The API re-judges
 * everything; this only decides what the form offers.
 */
export function returnEligibility(
  order: Pick<OrderDetail, 'status' | 'deliveredAt' | 'items'>,
  returns: readonly ReturnDetail[],
  now: Date,
): ReturnEligibility[] {
  const claimed = claimedByItem(returns);
  return order.items.map((item) => {
    const fulfilled = quantityToMilli(item.quantityFulfilled ?? item.quantity) ?? 0n;
    const remainingMilli = fulfilled - (claimed.get(item.id) ?? 0n);
    const remaining = milliToQuantity(remainingMilli > 0n ? remainingMilli : 0n);
    const windowEndsAt =
      order.deliveredAt === null
        ? null
        : new Date(
            new Date(order.deliveredAt).getTime() + item.returnWindowHours * 3_600_000,
          ).toISOString();
    let ineligibleReason: ReturnIneligibleReason | null = null;
    if (order.status !== 'delivered' || order.deliveredAt === null) {
      ineligibleReason = 'not_delivered';
    } else if (windowEndsAt !== null && now.getTime() > new Date(windowEndsAt).getTime()) {
      ineligibleReason = 'window_closed';
    } else if (!item.isReturnable && !item.isRefundable) {
      ineligibleReason = 'policy';
    } else if (remainingMilli <= 0n) {
      ineligibleReason = 'fully_claimed';
    }
    return {
      item,
      remaining,
      windowEndsAt,
      eligible: ineligibleReason === null,
      ineligibleReason,
    };
  });
}

/**
 * Resolutions admitted for a chosen set of items: money back
 * (refund/store_credit) needs every item refundable, replacement
 * needs every item returnable (the API's stricter reading).
 */
export function admittedResolutions(items: readonly OrderDetailItem[]): ReturnResolution[] {
  if (items.length === 0) return [];
  const admitted: ReturnResolution[] = [];
  if (items.every((item) => item.isRefundable)) admitted.push('refund', 'store_credit');
  if (items.every((item) => item.isReturnable)) admitted.push('replacement');
  return admitted;
}

/** Parses a typed quantity (Devanagari digits welcome) to milli-units. */
export function parseQuantityInput(raw: string): bigint | null {
  const normalized = toAsciiDigits(raw.trim());
  if (!/^\d+(?:\.\d{1,3})?$/.test(normalized)) return null;
  return quantityToMilli(normalized);
}

export interface ReturnJudgement {
  ok: boolean;
  errorKey:
    | 'returnNoItems'
    | 'returnQuantityInvalid'
    | 'returnResolutionInvalid'
    | 'returnDescriptionTooLong'
    | null;
  items: Array<{ orderItemId: string; quantity: string }>;
}

/** Judges the return form's selections against eligibility before any upload runs. */
export function judgeReturnForm(input: {
  eligibility: readonly ReturnEligibility[];
  /** orderItemId → typed quantity, for ticked items only. */
  selected: ReadonlyMap<string, string>;
  resolution: ReturnResolution;
  description: string;
}): ReturnJudgement {
  const fail = (errorKey: ReturnJudgement['errorKey']): ReturnJudgement => ({
    ok: false,
    errorKey,
    items: [],
  });
  if (input.selected.size === 0) return fail('returnNoItems');
  const byId = new Map(input.eligibility.map((entry) => [entry.item.id, entry]));
  const items: ReturnJudgement['items'] = [];
  const chosen: OrderDetailItem[] = [];
  for (const [orderItemId, rawQuantity] of input.selected) {
    const entry = byId.get(orderItemId);
    const milli = parseQuantityInput(rawQuantity);
    const remaining = entry === undefined ? null : quantityToMilli(entry.remaining);
    if (
      entry === undefined ||
      !entry.eligible ||
      milli === null ||
      milli <= 0n ||
      remaining === null ||
      milli > remaining
    ) {
      return fail('returnQuantityInvalid');
    }
    items.push({ orderItemId, quantity: milliToQuantity(milli) });
    chosen.push(entry.item);
  }
  if (!admittedResolutions(chosen).includes(input.resolution)) {
    return fail('returnResolutionInvalid');
  }
  if (input.description.trim().length > 1000) return fail('returnDescriptionTooLong');
  return { ok: true, errorKey: null, items };
}

// ---- return photo uploads -------------------------------------------------------------------------

export const RETURN_PHOTO_MAX_COUNT = 5;
export const RETURN_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const RETURN_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ReturnPhotoType = (typeof RETURN_PHOTO_TYPES)[number];

/**
 * Judges picked photos against the upload grant's rules before
 * any byte moves: at most 5, JPEG/PNG/WebP, ≤5 MiB each, non-empty.
 * A photo whose type/size the picker did not report is refused
 * here rather than failing the grant — the form says why.
 */
export function judgeReturnPhotos(
  files: readonly { type: string | null; size: number | null }[],
): files is readonly { type: ReturnPhotoType; size: number }[] {
  return (
    files.length <= RETURN_PHOTO_MAX_COUNT &&
    files.every(
      (file) =>
        file.type !== null &&
        (RETURN_PHOTO_TYPES as readonly string[]).includes(file.type) &&
        file.size !== null &&
        file.size > 0 &&
        file.size <= RETURN_PHOTO_MAX_BYTES,
    )
  );
}

/**
 * Where the grant's PUT goes and whether it carries the session.
 * The local adapter mints an API-relative URL: resolve it against
 * the API origin and send the bearer token (mobile has no cookie/
 * CSRF; the content PUT is auth-guarded). An absolute presigned
 * URL (S3) is signed as-is: an extra Authorization header would
 * break the signature, so none is sent. An absolute URL on the
 * API origin itself is still the guarded route and keeps the
 * session. The token is never logged.
 */
export function uploadPutTarget(
  grant: Pick<UploadGrant, 'uploadUrl'>,
  apiBaseUrl: string,
): { url: string; withSession: boolean } {
  const base = apiBaseUrl.replace(/\/+$/, '');
  if (grant.uploadUrl.startsWith('/')) {
    return { url: `${base}${grant.uploadUrl}`, withSession: true };
  }
  try {
    const target = new URL(grant.uploadUrl);
    const api = new URL(base);
    return { url: grant.uploadUrl, withSession: target.origin === api.origin };
  } catch {
    return { url: grant.uploadUrl, withSession: false };
  }
}

// ---- payment summary --------------------------------------------------------------------------------

/** Non-zero captured split rows, in method order, for the summary card. */
export function paidByMethodRows(
  summary: OrderDetail['paymentSummary'],
): Array<{ method: 'cod' | 'esewa' | 'khalti' | 'wallet'; amount: string }> {
  const methods = ['cod', 'esewa', 'khalti', 'wallet'] as const;
  return methods
    .map((method) => ({ method, amount: summary.paidByMethod[method] }))
    .filter((row) => (moneyToPaisa(row.amount) ?? 0n) !== 0n);
}

export function moneyNonZero(amount: string): boolean {
  return (moneyToPaisa(amount) ?? 0n) !== 0n;
}
