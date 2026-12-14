import type { ApiSchema } from '@etarkari/shared/api-types';
import type { AppConfig, PaymentMethod } from './checkout';

/**
 * Online payment handoff logic (T11.06, providers T11.05): the pure
 * decisions behind eSewa/Khalti checkout and wallet top-up.
 *
 * The contract the API already speaks: public config publishes
 * `esewaEnabled`/`khaltiEnabled` (merchant credentials configured —
 * a deployment fact); placement accepts the method only when its
 * flag is on; initiation (`POST /me/orders/:id/payments`,
 * `POST /me/wallet/topup`) answers a `redirect` handoff — signed
 * form fields to POST (eSewa) or a plain URL to navigate to
 * (Khalti, `fields: null`). The provider then returns the browser
 * to the API return route, which judges the payment server-side
 * (signature + status check / secret-key lookup) and 302s to the
 * storefront landing page with only `paymentId` + `outcome`.
 *
 * Nothing here trusts that outcome parameter: it is a hint for
 * which copy to show first, and the verdict always comes from
 * re-reading the payment (order payments list / wallet ledger)
 * until it is decided or the poll budget runs out. When both flags
 * are off — the COD pilot — every function here answers "not
 * available" and the UI renders exactly the disabled coming-soon
 * it rendered before T11.06.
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

// ---- initiation handoff ---------------------------------------------------------

export type PaymentRedirect = ApiSchema<'PaymentRedirect'>;

export type HandoffDecision =
  /** POST these fields to `url` as a form (eSewa's signed form). */
  | { kind: 'form'; url: string; fields: Array<[string, string]> }
  /** Navigate to `url` (Khalti's payment page). */
  | { kind: 'redirect'; url: string }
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
 * Judges an initiation `redirect`. A non-empty field set means the
 * provider wants a form POST — navigating there with a GET would
 * drop the signed fields and strand the payment, so the two shapes
 * are never conflated. Anything malformed is `missing`, and the
 * caller says so plainly instead of navigating somewhere guessed.
 */
export function judgeHandoff(redirect: PaymentRedirect | null | undefined): HandoffDecision {
  if (redirect === null || redirect === undefined) return { kind: 'missing' };
  const url = usableUrl(redirect.url);
  if (url === null) return { kind: 'missing' };
  if (redirect.fields !== null) {
    const fields = Object.entries(redirect.fields).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    );
    if (fields.length > 0) return { kind: 'form', url, fields };
  }
  return { kind: 'redirect', url };
}

// ---- pending payment record -------------------------------------------------------

/**
 * What the browser remembers across the provider trip, in
 * sessionStorage (dies with the tab, like the checkout attempt):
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
