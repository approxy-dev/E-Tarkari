import type { ApiSchema } from '@etarkari/shared/api-types';
import type { AppConfig, PaymentMethod } from './checkout';

/**
 * Online payment handoff logic (T11.06, providers T11.05): the pure
 * decisions behind eSewa/Khalti checkout and wallet top-up — the
 * mobile counterpart of web's `online-payment.ts`, with the same
 * rules and one transport difference (below).
 *
 * The contract the API already speaks: public config publishes
 * `esewaEnabled`/`khaltiEnabled` (merchant credentials configured —
 * a deployment fact); placement accepts the method only when its
 * flag is on; initiation (`POST /me/orders/:id/payments`,
 * `POST /me/wallet/topup`) answers a `redirect` handoff — signed
 * form fields to POST (eSewa) or a plain URL to navigate to
 * (Khalti, `fields: null`). The provider then returns the browser
 * to the API return route, which judges the payment server-side
 * (signature + status check / secret-key lookup). On mobile there
 * is no storefront landing: the customer comes back to the app,
 * which polls the payment record for the verdict.
 *
 * Nothing here trusts that outcome parameter: it is a hint for
 * which copy to show first, and the verdict always comes from
 * re-reading the payment (order payments list / wallet ledger)
 * until it is decided or the poll budget runs out. eSewa stays
 * selectable at checkout even while its flag is off (placing then
 * answers not-configured and keeps the cart); Khalti and the
 * pay-now/top-up surfaces still offer only enabled providers.
 */

export type OnlineMethod = Extract<PaymentMethod, 'esewa' | 'khalti'>;

export const ONLINE_METHODS: readonly OnlineMethod[] = ['esewa', 'khalti'];

export function isOnlineMethod(method: PaymentMethod): method is OnlineMethod {
  return method === 'esewa' || method === 'khalti';
}

/** Whether config offers this method. Unknown config offers nothing. */
export function onlineMethodEnabled(config: AppConfig | null, method: OnlineMethod): boolean {
  if (config === null) return false;
  return method === 'esewa' ? config.esewaEnabled : config.khaltiEnabled;
}

export function enabledOnlineMethods(config: AppConfig | null): OnlineMethod[] {
  return ONLINE_METHODS.filter((method) => onlineMethodEnabled(config, method));
}

/**
 * Whether checkout may select this method. eSewa is always
 * selectable, on equal footing with COD: when the merchant
 * account is not configured yet (`esewaEnabled` false) the
 * customer can still pick it and is told at place-order time to
 * choose COD instead — no order is created and the cart is kept
 * (see `placeEsewaCheckout`). Khalti keeps the older shape:
 * selectable only while its config flag is on.
 */
export function onlineMethodSelectable(config: AppConfig | null, method: OnlineMethod): boolean {
  return method === 'esewa' ? true : onlineMethodEnabled(config, method);
}

export type EsewaCheckoutResult<TOrder> =
  /** Not configured: nothing was placed, the cart is untouched. */
  | { kind: 'not-configured' }
  /**
   * Order placed and eSewa initiation handed off. The payment is
   * whatever the server said it is (`pending` for a fresh
   * initiation) — never marked paid here; only the provider
   * return + server verification can decide it.
   */
  | { kind: 'pending'; order: TOrder; paymentStatus: string }
  /**
   * Order placed but initiation/handoff failed: the order stays
   * unpaid and the confirmation/order page offers the retry.
   */
  | { kind: 'initiation-failed'; order: TOrder; error: unknown };

/**
 * The eSewa place-order flow, shared shape for web and mobile:
 * not configured -> place nothing; configured -> place the order
 * with `paymentMethod: 'esewa'`, then initiate the payment and
 * hand off to the provider (web form POST / mobile browser).
 * A placement failure propagates (no order, caller renders the
 * API error); an initiation failure is returned, not thrown, so
 * the caller can land on the unpaid order's retry surface.
 */
export async function placeEsewaCheckout<TOrder>(input: {
  config: AppConfig | null;
  placeOrder: () => Promise<TOrder>;
  initiatePayment: (order: TOrder) => Promise<{ status: string }>;
}): Promise<EsewaCheckoutResult<TOrder>> {
  if (!onlineMethodEnabled(input.config, 'esewa')) {
    return { kind: 'not-configured' };
  }
  const order = await input.placeOrder();
  try {
    const payment = await input.initiatePayment(order);
    return { kind: 'pending', order, paymentStatus: payment.status };
  } catch (error) {
    return { kind: 'initiation-failed', order, error };
  }
}

// ---- initiation handoff ---------------------------------------------------------

export type PaymentRedirect = ApiSchema<'PaymentRedirect'>;

export type MobileHandoffDecision =
  /** Open this URL in the browser (`Linking.openURL`). */
  | { kind: 'open'; url: string }
  /** No usable handoff: initiation answered nothing to send the customer to. */
  | { kind: 'missing' };

function usableUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The API-hosted eSewa form page for one pending payment.
 *
 * eSewa initiation is a signed form the browser must POST, and
 * `Linking.openURL` can only GET — opening the form URL directly
 * would drop the signed fields and strand the payment. So the API
 * serves an auto-submit page (`GET …/esewa/handoff`) that
 * re-derives and re-signs the form server-side; the app proves it
 * holds the initiation by presenting the form's own `signature`
 * (an HMAC of amount/uuid/product — replaying it can only re-post
 * this same payment's form, never forge another). The signature
 * must belong to this payment: `transaction_uuid` is the payment
 * id, checked here before the URL is even built.
 */
export function esewaHandoffUrl(
  apiBaseUrl: string,
  paymentId: string,
  fields: Record<string, string>,
): string | null {
  const signature = fields.signature;
  if (typeof signature !== 'string' || signature === '') return null;
  if (fields.transaction_uuid !== paymentId) return null;
  const base = usableUrl(apiBaseUrl);
  if (base === null) return null;
  const url = new URL('/api/v1/webhooks/payments/esewa/handoff', base);
  url.searchParams.set('paymentId', paymentId);
  url.searchParams.set('signature', signature);
  return url.toString();
}

/**
 * Judges an initiation `redirect` for the browser trip: Khalti's
 * fieldless payment URL opens as-is; eSewa's signed fields open
 * through the API handoff page above. Anything malformed is
 * `missing`, and the caller says so plainly instead of opening
 * somewhere guessed.
 */
export function judgeMobileHandoff(
  redirect: PaymentRedirect | null | undefined,
  paymentId: string,
  apiBaseUrl: string,
): MobileHandoffDecision {
  if (redirect === null || redirect === undefined) return { kind: 'missing' };
  if (redirect.fields !== null && Object.keys(redirect.fields).length > 0) {
    const url = esewaHandoffUrl(apiBaseUrl, paymentId, redirect.fields);
    return url === null ? { kind: 'missing' } : { kind: 'open', url };
  }
  const url = usableUrl(redirect.url);
  return url === null ? { kind: 'missing' } : { kind: 'open', url };
}

// ---- pending payment record -------------------------------------------------------

/**
 * What the app remembers across the provider trip, in the
 * persistent store (AsyncStorage where installed):
 * which payment it sent the customer to pay, so the return landing
 * can poll the right record even when the provider's return
 * parameters are absent (eSewa's failure landing names no
 * payment). It carries no secret — ids, method and amount only —
 * and it is cleared once the payment is decided.
 */
export interface PendingOnlinePayment {
  kind: 'order' | 'topup';
  paymentId: string;
  /** Set for order payments, null for wallet top-ups. */
  orderId: string | null;
  method: OnlineMethod;
  amount: string;
  createdAtMs: number;
}

export const PENDING_PAYMENT_KEY = 'etarkari.payment.pending.v1';

/** A pending record older than this is not the trip the customer just took. */
export const PENDING_PAYMENT_MAX_AGE_MS = 2 * 60 * 60_000;

export function serializePendingPayment(pending: PendingOnlinePayment): string {
  return JSON.stringify(pending);
}

export function parsePendingPayment(
  raw: string | null | undefined,
  nowMs: number,
): PendingOnlinePayment | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      (parsed.kind !== 'order' && parsed.kind !== 'topup') ||
      typeof parsed.paymentId !== 'string' ||
      parsed.paymentId === '' ||
      (parsed.orderId !== null && typeof parsed.orderId !== 'string') ||
      (parsed.method !== 'esewa' && parsed.method !== 'khalti') ||
      typeof parsed.amount !== 'string' ||
      typeof parsed.createdAtMs !== 'number' ||
      nowMs - parsed.createdAtMs > PENDING_PAYMENT_MAX_AGE_MS ||
      parsed.createdAtMs > nowMs
    ) {
      return null;
    }
    return {
      kind: parsed.kind,
      paymentId: parsed.paymentId,
      orderId: parsed.orderId,
      method: parsed.method,
      amount: parsed.amount,
      createdAtMs: parsed.createdAtMs,
    };
  } catch {
    return null;
  }
}

// ---- initiation idempotency ---------------------------------------------------------

/**
 * One initiation attempt per scope (`order:<id>:<method>` /
 * `topup:<method>:<amount>`): the key is kept so a retry after a
 * lost response replays the same payment — the API re-answers its
 * handoff — instead of minting a second attempt that supersedes
 * the one the customer may already be paying. A decided payment
 * clears the key (the next initiation is a genuinely new attempt).
 */
export interface InitiationAttempt {
  scope: string;
  key: string;
}

export const INITIATION_ATTEMPT_KEY = 'etarkari.payment.initiation.v1';

export function initiationScope(
  pending: Pick<PendingOnlinePayment, 'kind' | 'orderId' | 'method' | 'amount'>,
): string {
  return pending.kind === 'order'
    ? `order:${pending.orderId ?? ''}:${pending.method}`
    : `topup:${pending.method}:${pending.amount}`;
}

export function initiationAttemptFor(
  stored: InitiationAttempt | null,
  scope: string,
  mint: () => string,
): InitiationAttempt {
  if (stored !== null && stored.scope === scope && stored.key !== '') return stored;
  return { scope, key: mint() };
}

export function parseInitiationAttempt(raw: string | null | undefined): InitiationAttempt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.scope === 'string' && parsed.scope !== '' && typeof parsed.key === 'string') {
      return { scope: parsed.scope, key: parsed.key };
    }
    return null;
  } catch {
    return null;
  }
}

// ---- return landing + verification polling -------------------------------------------

export type ReturnOutcome = 'paid' | 'failed' | 'duplicate';

/**
 * The landing parameters the API return route 302s with. A hint
 * only — anyone can type `?outcome=paid` — so the page polls the
 * payment record for the verdict and uses this solely to choose
 * the first copy while it checks.
 */
export function parseReturnParams(params: { outcome?: string | null; paymentId?: string | null }): {
  outcome: ReturnOutcome | null;
  paymentId: string | null;
} {
  const outcome =
    params.outcome === 'paid' || params.outcome === 'failed' || params.outcome === 'duplicate'
      ? params.outcome
      : null;
  const paymentId =
    typeof params.paymentId === 'string' && params.paymentId !== '' ? params.paymentId : null;
  return { outcome, paymentId };
}

export type PaymentVerdict = 'paid' | 'failed' | 'pending';

/**
 * One payment attempt's status as a verdict. A refunded payment
 * was paid first — the customer returning from the provider hears
 * "confirmed", and the refund itself is the order page's story.
 */
export function paymentStatusVerdict(status: string): PaymentVerdict {
  if (status === 'paid' || status === 'refunded' || status === 'partially_refunded') return 'paid';
  if (status === 'failed') return 'failed';
  return 'pending';
}

/** The verdict for one attempt in an order's payments list, when present. */
export function orderPaymentVerdict(
  payments: readonly { id: string; status: string }[],
  paymentId: string,
): PaymentVerdict | null {
  const payment = payments.find((candidate) => candidate.id === paymentId);
  return payment === undefined ? null : paymentStatusVerdict(payment.status);
}

/**
 * Whether the wallet ledger already carries this top-up's credit.
 * The credit row is written in the same transaction that marks
 * the top-up paid, so its presence is the paid verdict; its
 * absence proves nothing yet (still pending, or failed — the
 * landing copy covers both without claiming either).
 */
export function topupCreditFound(
  entries: readonly { reason: string; paymentId: string | null }[],
  paymentId: string,
): boolean {
  return entries.some((entry) => entry.reason === 'topup' && entry.paymentId === paymentId);
}

/** Poll cadence for verification: 2s, 15 attempts — 30s of checking. */
export const PAYMENT_POLL_INTERVAL_MS = 2_000;
export const PAYMENT_POLL_MAX_ATTEMPTS = 15;

export type PollDecision = PaymentVerdict | 'timeout';

/**
 * Whether to keep polling. A decided verdict stops immediately;
 * a still-pending (or unreadable) payment polls until the budget
 * runs out, then the page says "still being confirmed — do not
 * pay again" rather than guessing. The provider return usually
 * judged the payment before the landing even rendered, so the
 * first read normally decides.
 */
export function judgePaymentPoll(input: {
  verdict: PaymentVerdict | null;
  /** Polls already completed, including the one that produced `verdict`. */
  attempts: number;
}): PollDecision {
  if (input.verdict === 'paid' || input.verdict === 'failed') return input.verdict;
  if (input.attempts >= PAYMENT_POLL_MAX_ATTEMPTS) return 'timeout';
  return 'pending';
}
