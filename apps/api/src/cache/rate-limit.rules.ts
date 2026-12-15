import type { RateLimitOptions } from '../common/decorators/rate-limit.decorator.js';

/**
 * The rate-limit policy, in one place.
 *
 * Every number the spec fixes lives here rather than on a controller method, so
 * the whole policy can be read at once and reviewed as a policy. `windowSeconds`
 * is in seconds; the busywork of converting to milliseconds belongs to the
 * adapter.
 *
 * Limits that the operator can tune come from `AppConfig` (the OTP caps), and
 * are resolved in the guard rather than duplicated here.
 */

/** Applied to every route that is not `@SkipRateLimit`. */
export const GLOBAL_RATE_LIMIT: RateLimitOptions = {
  bucket: 'global',
  key: 'ip',
  limit: 120,
  windowSeconds: 60,
};

/**
 * Global coarse limits by route class (overnight fix 5). The old
 * single 120/min/IP bucket locked out everyone behind one Nepal
 * carrier CGNAT / office / campus NAT: a store console plus its
 * customers shared one allowance. Classes separate the traffic so
 * browsing cannot spend the auth budget (and vice versa), reads get
 * a CGNAT-sized ceiling, and authenticated traffic additionally
 * keys on the bearer token so one account cannot hide inside a NAT
 * crowd — while the per-route user/phone/IP limits below remain
 * the precise abuse bounds. Auth stays at the old tight bound.
 */
export const GLOBAL_RATE_LIMITS = {
  /** Login/OTP/refresh surfaces: credential guessing stays tight per IP. */
  auth: { limit: 120, windowSeconds: 60 },
  /** GET/HEAD browsing: many shoppers legitimately share one NAT IP. */
  read: { limit: 600, windowSeconds: 60 },
  /** Mutations from one IP (anonymous or aggregate NAT traffic). */
  write: { limit: 300, windowSeconds: 60 },
  /** Per bearer token, across classes: one account's own ceiling. */
  authenticated: { limit: 240, windowSeconds: 60 },
} as const;

/**
 * Note on `@auth/*` entries: these are the limits from §7.5. They are declared
 * now, with the routes that will use them, because writing the numbers down in
 * one file is what makes a later "why is login limited to 10?" answerable.
 */
export const RATE_LIMITS = {
  /**
   * Login is limited both per IP and per identifier. Two keys, because they
   * stop different attacks: the IP key stops one host trying many accounts, the
   * identifier key stops a botnet trying one account from many hosts.
   */
  consoleLoginIp: {
    bucket: 'consoleLoginIp',
    key: 'ip',
    limit: 20,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  consoleLoginIdentifier: {
    bucket: 'consoleLoginIdentifier',
    key: 'identifier',
    limit: 10,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  /** TOTP attempts are per authenticated user: the password is already known. */
  consoleTotp: {
    bucket: 'consoleTotp',
    key: 'user',
    limit: 5,
    windowSeconds: 5 * 60,
    failClosed: true,
  },
  /**
   * Rotation proof (password + current factor at enroll/start) gets its
   * own bucket at the same numbers: sharing `consoleTotp` would let a
   * legitimate rotation (start proof + confirm) starve the login
   * second-factor budget, and a stolen session guessing codes here
   * must not lock the owner out of logging in either.
   */
  consoleMfaRotation: {
    bucket: 'consoleMfaRotation',
    key: 'user',
    limit: 5,
    windowSeconds: 5 * 60,
    failClosed: true,
  },
  /** A second-factor prompt must not be brute-forced in 6 digits. */
  otpVerify: {
    bucket: 'otpVerify',
    key: 'phone',
    limit: 10,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  refresh: { bucket: 'refresh', key: 'ip', limit: 60, windowSeconds: 60 },
  passwordReset: {
    bucket: 'passwordReset',
    key: 'phone',
    limit: 5,
    windowSeconds: 60 * 60,
    failClosed: true,
  },
  /**
   * Enrollment starts mint a fresh secret each time; bounded per user so a
   * stolen enroll token cannot churn secrets (and invalidate the legitimate
   * authenticator entry) in a loop. Enforced in the service, like the login
   * and MFA limits, because the identity is known only after the token is
   * verified — a route guard cannot key on it.
   */
  consoleEnrollStart: {
    bucket: 'consoleEnrollStart',
    key: 'user',
    limit: 10,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  /** Current-password guesses from a live session, per user. Service-enforced. */
  consolePasswordChange: {
    bucket: 'consolePasswordChange',
    key: 'user',
    limit: 10,
    windowSeconds: 15 * 60,
    failClosed: true,
  },
  /** `GET /app/config` runs once per app launch; this bounds a misbehaving client. */
  appConfig: { bucket: 'appConfig', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Device registration/unregistration (T2.16), per authenticated user.
   * A client registers on launch and on token rotation — a handful of
   * calls a day — so 30 per 15 minutes is generous headroom that still
   * bounds token churn (each registration can reassign a row and prune)
   * from a single account across many IPs, which the global IP limit
   * cannot see. Both handlers share the rule and therefore one bucket:
   * the budget is for device mutations, not for each verb separately.
   */
  devices: { bucket: 'devices', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Upload mutations (T3.02): create, content PUT and confirm share one
   * per-user bucket, because the budget is for upload *flows* — a
   * catalog import session legitimately runs dozens of
   * create/PUT/confirm triples, while a loop minting grants (each one
   * a database row and, after PUT, up to 10 MiB of disk) is exactly
   * what must be bounded. 60 per 15 minutes is ~20 full flows.
   */
  uploads: { bucket: 'uploads', key: 'user', limit: 60, windowSeconds: 15 * 60 },
  /**
   * Upload reads (T3.02): status and owner/admin download. Generous —
   * a console reviewing rider documents opens many files — but bounded
   * per user so a stolen session cannot enumerate/download in a loop
   * faster than this. The public file route deliberately has no route
   * rule: keys are unguessable UUIDs, responses are cacheable, and the
   * global 120/min IP limit is the bound (roadmap §3 rule 9 note).
   */
  uploadReads: { bucket: 'uploadReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Store mutations (T3.03): create, patch, open/close, delete and
   * staff writes share one per-user bucket. A console session setting
   * up a store makes a handful of these; the bound is on loops —
   * slug-squatting creates, staff-provisioning spam (each mints a user
   * account), open/close flapping. 30 per 15 minutes is generous for
   * setup and still caps account minting.
   */
  storeMutations: { bucket: 'storeMutations', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Store reads (T3.03): mine, get, staff list. Bounded per user so a
   * stolen console session cannot enumerate store ids (or harvest
   * staff phone numbers) faster than this; the global IP limit is the
   * outer bound.
   */
  storeReads: { bucket: 'storeReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Public delivery quote (T3.04): per IP, because the caller is an
   * anonymous shopper (Phase 4 discovery quotes before login). A map
   * pin drag legitimately re-quotes; 60/min bounds scraping of every
   * store's fee table from one address, under the global 120/min.
   * Config reads/writes reuse `storeReads`/`storeMutations` above.
   */
  deliveryQuote: { bucket: 'deliveryQuote', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Category mutations (T3.05): admin taxonomy edits share one
   * per-user bucket, like store mutations. Setting up a taxonomy is
   * a handful of writes; 30 per 15 minutes bounds a loop minting
   * categories (each one a row the public tree then carries).
   */
  categoryMutations: {
    bucket: 'categoryMutations',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin category reads (T3.05): list and get, inactive included.
   * Bounded per user like store reads; the global IP limit is the
   * outer bound.
   */
  categoryReads: { bucket: 'categoryReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Public category tree (T3.05): per IP, because shoppers fetch it
   * before login (and the response is cacheable for a minute). 60/min
   * bounds scraping under the global 120/min.
   */
  publicCategories: { bucket: 'publicCategories', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Product mutations (T3.06): create/patch/delete share one per-user
   * bucket. Catalog setup is bulkier than store config — an owner
   * stocking a shop legitimately adds dozens of products in a sitting
   * — so 60 per 15 minutes, double the store-mutation budget, still
   * bounding a loop minting catalog rows.
   */
  productMutations: { bucket: 'productMutations', key: 'user', limit: 60, windowSeconds: 15 * 60 },
  /**
   * Public product list/detail (T3.06): per IP, because anonymous
   * shoppers browse before login; the same routes also serve the
   * owner's console list (`includeInactive`), so the bound is CGNAT-sized (600/min/IP,
   * overnight fix 5) rather than the tighter quote/tree bound — catalog
   * browsing is the shopfront's main traffic. Declared explicitly so
   * the policy is readable here (roadmap §3 rule 9).
   */
  publicProducts: { bucket: 'publicProducts', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Variant mutations (T3.07): create/patch/delete share one per-user
   * bucket, sized like product mutations — pricing a catalog is the
   * same bulk sitting — but a separate bucket, so stocking products
   * and pricing their variants do not spend each other's budget.
   */
  variantMutations: { bucket: 'variantMutations', key: 'user', limit: 60, windowSeconds: 15 * 60 },
  /**
   * Public variant list/detail (T3.07): per IP at the global bound,
   * like public products — shoppers read variants before login and
   * the same routes serve the console's management view.
   */
  publicVariants: { bucket: 'publicVariants', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Inventory mutations (T3.08): movements and threshold patches
   * share one per-user bucket. Receiving a delivery is bulkier than
   * catalog setup — a morning restock touches dozens of products,
   * and spoilage write-offs follow — so 120 per 15 minutes, double
   * the product budget, still bounding a loop minting ledger rows.
   * A separate bucket so stocking, pricing and receiving do not
   * spend each other's budget.
   */
  inventoryMutations: {
    bucket: 'inventoryMutations',
    key: 'user',
    limit: 120,
    windowSeconds: 15 * 60,
  },
  /**
   * Inventory reads (T3.08): list, detail and movement history.
   * Bounded per user like store reads — exact stock is enumerable
   * value, and a stolen console session should not scrape it (or
   * the ledger) faster than this; the global IP limit is the outer
   * bound.
   */
  inventoryReads: { bucket: 'inventoryReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Batch mutations (T3.09): create/patch/discard share one
   * per-user bucket, sized like inventory mutations — recording a
   * morning delivery is one batch per product, dozens in a sitting.
   * A separate bucket so receiving movements and recording batches
   * do not spend each other's budget.
   */
  batchMutations: { bucket: 'batchMutations', key: 'user', limit: 120, windowSeconds: 15 * 60 },
  /**
   * Batch reads (T3.09): list, detail and the near-expiry list.
   * Bounded per user like inventory reads — cost price and supplier
   * are margin data a stolen console session should not scrape
   * faster than this; the global IP limit is the outer bound.
   */
  batchReads: { bucket: 'batchReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Admin store decisions (T3.10): approve/suspend/close and
   * commission edits share one per-user bucket, separate from the
   * owner's `storeMutations` so store setup and platform decisions
   * do not spend each other's budget. Reviewing an approval queue
   * is a handful of decisions; 30 per 15 minutes bounds a loop
   * flipping store statuses with a stolen admin session.
   */
  adminStoreMutations: {
    bucket: 'adminStoreMutations',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin store reads (T3.10): the approval queue list and detail,
   * owner phone included. Bounded per user like store reads.
   */
  adminStoreReads: { bucket: 'adminStoreReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Public store discovery (T4.01): list and slug profile share one
   * per-IP bucket, because anonymous shoppers browse before login
   * and this is the shopfront's main traffic — the `publicProducts`
   * bound, not the quote's tighter 60. Declared explicitly so the
   * policy is readable here (roadmap §3 rule 9). Console reads that
   * fall through the slug handler (`/stores/mine`, `/stores/:id`)
   * also spend this bucket; see the discovery controller.
   */
  publicStores: { bucket: 'publicStores', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Public catalog discovery + product detail (T4.02): per IP at the
   * global bound, like `publicStores`/`publicProducts` — anonymous
   * shoppers browse and search before login, and this is the
   * shopfront's main traffic. A separate bucket from the shelf's
   * `publicProducts` so search-as-you-type cannot spend the budget
   * the console list reads under (and the reverse).
   */
  publicCatalog: { bucket: 'publicCatalog', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Favorites list (T4.03): per authenticated customer, like store
   * reads — the list is private saved state, and a stolen session
   * should not page through it (joining live price/stock per row)
   * faster than this; the global IP limit is the outer bound.
   */
  favoriteReads: { bucket: 'favoriteReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Favorite save/remove (T4.03): PUT and DELETE share one per-user
   * bucket, because the budget is for list curation, not each verb.
   * Heart-toggling through a catalog is dozens of calls in a sitting,
   * so 120 per 15 minutes is generous headroom that still bounds a
   * loop churning rows against the 500 cap from one account across
   * many IPs, which the global IP limit cannot see.
   */
  favoriteMutations: {
    bucket: 'favoriteMutations',
    key: 'user',
    limit: 120,
    windowSeconds: 15 * 60,
  },
  /**
   * Cart read (T4.04): per authenticated customer, like favorite
   * reads — the cart is private state joining live price/stock per
   * line, and a stolen session should not poll it faster than this;
   * the global IP limit is the outer bound.
   */
  cartReads: { bucket: 'cartReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Cart mutations (T4.04): add/patch/remove/clear share one per-user
   * bucket, because the budget is for building a cart, not each
   * verb. Stepper tapping through a weekly shop is the busiest
   * legitimate pattern in the shopfront — hundreds of calls in a
   * sitting — so 300 per 15 minutes, while still bounding a loop
   * churning lines against the 100-line cap from one account across
   * many IPs, which the global IP limit cannot see.
   */
  cartMutations: { bucket: 'cartMutations', key: 'user', limit: 300, windowSeconds: 15 * 60 },
  /**
   * Checkout quote (T4.05): per authenticated customer, like cart
   * reads — the quote recomputes on every cart, address and coupon
   * change on the checkout screen, and each call joins lines,
   * stock, the delivery quote and offer eligibility (including a
   * coupon-code lookup, which this bound also keeps from becoming
   * a code-probing oracle). 120/min is the cart-read bound.
   */
  checkoutQuote: { bucket: 'checkoutQuote', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Offer mutations (T4.06): store create/patch/delete share one
   * per-user bucket, sized like product mutations — setting up a
   * promotion calendar is a handful of writes; 60 per 15 minutes
   * bounds a loop minting offers (each squatting a global code).
   */
  offerMutations: { bucket: 'offerMutations', key: 'user', limit: 60, windowSeconds: 15 * 60 },
  /**
   * Offer management reads (T4.06): the management list/detail.
   * Bounded per user like store reads.
   */
  offerReads: { bucket: 'offerReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Admin offer mutations (T4.06): platform CRUD plus approve/reject
   * share one per-user bucket, separate from the owner's so an
   * approval-queue session and store setup do not spend each
   * other's budget. 60 per 15 minutes: reviewing a queue is more
   * decisions than store approvals, still loop-bounded.
   */
  adminOfferMutations: {
    bucket: 'adminOfferMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /** Admin offer reads (T4.06): list/detail, bounded per user like admin store reads. */
  adminOfferReads: { bucket: 'adminOfferReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Public store offers (T4.06): per IP at the global bound, like
   * `publicCatalog` — shoppers read promotions before login. The
   * same route serves the management widening, so the bound is
   * 120/min rather than the quote's tighter 60.
   */
  publicOffers: { bucket: 'publicOffers', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Order placement (T4.07): per authenticated customer. A real
   * customer places a handful of orders a day; retries with the
   * same Idempotency-Key are legitimate and spend the same bucket,
   * so 30 per 15 minutes leaves room for a flaky network while
   * bounding a loop minting orders (each reserving stock and
   * consuming coupon usage) from one account across many IPs.
   */
  orderPlacement: { bucket: 'orderPlacement', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Customer order reads (T4.08): list + detail share one per-user
   * bucket at the offer/favorite-read bound. Status polling (the
   * T4.10 default) is a detail read every few seconds while an
   * order is live; 120/min leaves that room while bounding a loop.
   */
  orderReads: { bucket: 'orderReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Customer live tracking (T6.07): its own per-user bucket at
   * the order-read bound, so the tracking poll (every few
   * seconds while a rider moves, ETag-revalidated per ADR 0022)
   * never starves the detail/list reads sharing `orderReads`,
   * and a tracking loop cannot spend their budget either.
   * 120/min is a poll every half second — far above the
   * suggested cadence, still loop-bounding.
   */
  orderTracking: { bucket: 'orderTracking', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Customer order cancel (T4.08): per user, sized like placement
   * — a real customer cancels rarely, a loop flipping orders
   * (each releasing stock and queueing refunds) is bounded.
   */
  orderCancel: { bucket: 'orderCancel', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Store order queue + detail reads (T4.09): per user at the
   * order-read bound. The queue is a polling surface — a packing
   * bench refreshing every few seconds while orders are live —
   * and 120/min leaves that room while bounding a loop.
   */
  storeOrderReads: { bucket: 'storeOrderReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Store order operations (T4.09): accept/reject/preparing/ready
   * plus one weigh call per line, per user. A busy bench working
   * a queue legitimately makes hundreds of calls in a quarter
   * hour (a 20-line order is 24 calls alone), so the bound is
   * 300 per 15 minutes — still loop-bounding, never bench-blocking.
   */
  storeOrderMutations: {
    bucket: 'storeOrderMutations',
    key: 'user',
    limit: 300,
    windowSeconds: 15 * 60,
  },
  /**
   * Payment initiation (T5.02): per user, sized like placement —
   * each call can mint a pending payment, supersede the previous
   * attempt or debit the wallet, so a loop flipping methods is
   * bounded while a customer retrying a flaky provider checkout
   * (replays spend the same bucket) still fits.
   */
  paymentInitiation: {
    bucket: 'paymentInitiation',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Payment-attempt reads (T5.02): per user at the order-read
   * bound — the client polls attempts while a provider payment
   * settles, beside the order-detail poll.
   */
  paymentReads: { bucket: 'paymentReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Provider payment webhooks (T5.03): per IP, because the caller
   * is the provider, not a user — there is no session to key on,
   * and the signature is the authentication. 120/min at the
   * global bound: a provider legitimately bursts callbacks (and
   * retries them) from few addresses, so a tighter limit would
   * refuse real money events, while the bound still caps a flood
   * of forged callbacks at the signature check. Separate bucket
   * so webhook traffic never spends a customer's budget.
   */
  paymentWebhooks: { bucket: 'paymentWebhooks', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Wallet reads (T5.04): balance + ledger page, per user at
   * the order-read bound — the client polls it while a top-up
   * settles, beside the payment-attempt poll. Separate bucket
   * so ledger paging never spends the order-read budget.
   */
  walletReads: { bucket: 'walletReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Wallet top-up initiation (T5.04): per user, sized like
   * payment initiation — each call can mint a pending top-up
   * payment, so a loop is bounded while a customer retrying a
   * flaky provider checkout (replays spend the same bucket)
   * still fits. Separate bucket so top-up retries never spend
   * the order-payment budget, or the reverse.
   */
  walletTopup: { bucket: 'walletTopup', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Admin refund decisions (T5.05): process/fail share one
   * per-user bucket, separate from the admin store/offer
   * buckets so working one queue never spends another's
   * budget. 60 per 15 minutes, the admin-offer bound:
   * clearing a refund backlog is dozens of decisions, still
   * loop-bounded for a stolen admin session moving money.
   */
  adminRefundMutations: {
    bucket: 'adminRefundMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /** Admin refund reads (T5.05): queue list/detail, customer phone included, at the admin-read bound. */
  adminRefundReads: { bucket: 'adminRefundReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Return reads (T5.06): customer list/detail and the store queue
   * share one per-user bucket at the order-read bound — the
   * customer polls a claim's status, the store works its queue.
   * Separate bucket so return polling never spends the order or
   * refund budget.
   */
  returnReads: { bucket: 'returnReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Customer return claims (T5.06): per user, sized like order
   * placement — a real customer claims rarely, a loop minting
   * claims (each locking an order and attaching photos) is bounded.
   */
  returnClaims: { bucket: 'returnClaims', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Store/admin return decisions (T5.06): approve/reject/
   * schedule-pickup/receive/complete share one per-user bucket at
   * the admin-refund bound — clearing a returns backlog is dozens
   * of decisions, still loop-bounding for a stolen console session
   * completing returns into refunds and replacement orders.
   */
  storeReturnMutations: {
    bucket: 'storeReturnMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Reorder (T5.07): per user, sized like order placement — a
   * real customer reorders a handful of times a day, and each
   * call can abandon and rebuild a whole cart (up to 100 lines),
   * so a loop churning carts is bounded. Separate bucket so
   * reorder never spends the placement or cart-mutation budget.
   */
  orderReorder: { bucket: 'orderReorder', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * Review creation (T5.08): per user, sized like order placement
   * — a customer reviews a handful of delivered orders, and the
   * bound caps a loop probing order ids or churning the public
   * rating aggregates from one account across many IPs.
   */
  reviewCreate: { bucket: 'reviewCreate', key: 'user', limit: 30, windowSeconds: 15 * 60 },
  /**
   * My-reviews list (T5.08): per user at the order-read bound.
   * Separate bucket so paging reviews never spends the order or
   * return budget.
   */
  reviewReads: { bucket: 'reviewReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Public store reviews (T5.08): per IP at the global bound, like
   * `publicStores` — anonymous shoppers read reviews before login,
   * beside the store profile. Separate bucket so review paging
   * cannot spend the discovery budget, or the reverse.
   */
  publicReviews: { bucket: 'publicReviews', key: 'ip', limit: 600, windowSeconds: 60 },
  /**
   * Admin reports (T5.09 payments, T7.08 overview + riders): per
   * user, tighter than the admin queue reads — each call
   * aggregates over up to 366 days (the payments report plus
   * the full reconciliation checks), so these are the most
   * expensive reads an admin session can fire, and they share
   * one budget. 30/min is still a console refreshing freely; it
   * bounds a loop scanning ranges.
   */
  adminReportReads: { bucket: 'adminReportReads', key: 'user', limit: 30, windowSeconds: 60 },
  /**
   * Rider profile mutations (T6.01): onboard, PATCH and document
   * attach share one per-user bucket, tighter than order placement.
   * Each onboarding attempt answers whether a citizenship/license
   * number is already registered (the field's own 409), so the
   * bucket is also the bound on probing other riders' identity
   * numbers from one account; a real rider onboards once, attaches
   * at most five documents and corrects a typo or two.
   */
  riderProfileMutations: {
    bucket: 'riderProfileMutations',
    key: 'user',
    limit: 20,
    windowSeconds: 15 * 60,
  },
  /** Rider profile read (T6.01): per user at the order-read bound; the client polls it while KYC is pending. */
  riderProfileReads: { bucket: 'riderProfileReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Admin KYC decisions (T6.02): approve/reject, per-document
   * review and commission edits share one per-user bucket, sized
   * like admin offer decisions — a queue is worked in dozens, and
   * the bound stops a stolen admin session flipping KYC states or
   * commission rates in a loop.
   */
  adminRiderMutations: {
    bucket: 'adminRiderMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin rider reads (T6.02): the KYC queue and the detail read,
   * which mints signed document URLs — tighter than the other
   * admin queue reads (120/min) because each detail answer is a
   * bundle of short-lived capabilities for private documents.
   * 60/min still lets a reviewer work a queue without waiting.
   */
  adminRiderReads: { bucket: 'adminRiderReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Signed private-document downloads (T6.02): per IP, because the
   * fetch is unauthenticated (the signature is the credential) and
   * there is no user to key on. A reviewer opening every document
   * on a detail page is a handful of fetches; 60/min bounds
   * guessing and replay loops from one address.
   */
  signedDownloadReads: { bucket: 'signedDownloadReads', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Rider availability toggles (T6.03): online/offline share one
   * per-user bucket. A rider toggles a handful of times a shift;
   * 60/15 min absorbs flaky-network retries and app restarts
   * while bounding status flapping (each online also writes a
   * location + audit row).
   */
  riderAvailabilityMutations: {
    bucket: 'riderAvailabilityMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Rider location pings (T6.03): per user, generous but bounded.
   * The mobile client pings roughly every 5–15 s while online or
   * busy (4–12/min); 120/min is 2/s sustained — an order of
   * magnitude of headroom for GPS burst retries, while still
   * capping a stuck client loop. History appends are throttled
   * to one per 30 s in the database regardless, so the bucket
   * bounds current-location writes, not retained rows.
   */
  riderLocationPings: { bucket: 'riderLocationPings', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Dispatch offer reads (T6.04): per user. Offers live 30 s and
   * push is Phase 7, so the rider client polls this while online
   * — every 5 s is 12/min; 120/min is the location-ping bound,
   * an order of magnitude of headroom that still caps a stuck
   * poll loop. The answer is the caller's own offers only.
   */
  riderAssignmentReads: {
    bucket: 'riderAssignmentReads',
    key: 'user',
    limit: 120,
    windowSeconds: 60,
  },
  /**
   * Dispatch accept/reject (T6.04): per user. A rider answers a
   * handful of offers an hour; 60/15 min absorbs double-taps and
   * flaky-network retries while bounding accept/reject churn
   * (each reject also re-dispatches, writing fresh offers).
   */
  riderAssignmentMutations: {
    bucket: 'riderAssignmentMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin manual assign (T6.04): per user, sized like the other
   * admin decision buckets — a fallback worked by hand when
   * dispatch found nobody, not a loop a stolen session should
   * be able to assign orders through.
   */
  adminDispatchMutations: {
    bucket: 'adminDispatchMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Pull-listing reads (T6.05): per user, the offer-read bound.
   * The rider refreshes the available list while online looking
   * for work; 120/min caps a stuck poll loop while leaving a
   * 5-second refresh an order of magnitude of headroom. The
   * answer is ready orders near the caller's own pin only.
   */
  riderAvailableOrderReads: {
    bucket: 'riderAvailableOrderReads',
    key: 'user',
    limit: 120,
    windowSeconds: 60,
  },
  /**
   * Pull claims (T6.05): per user, the accept/reject bound. A
   * claim assigns an order and cancels its open offers, so the
   * bucket bounds claim churn (and probing order ids) while
   * absorbing double-taps and flaky-network retries.
   */
  riderAvailableOrderClaims: {
    bucket: 'riderAvailableOrderClaims',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Current-order reads (T6.06): per user at the offer-read
   * bound. The rider client polls its active delivery while
   * riding; 120/min caps a stuck poll loop. The answer is the
   * caller's own delivery only, phone masked until pickup.
   */
  riderCurrentOrderReads: {
    bucket: 'riderCurrentOrderReads',
    key: 'user',
    limit: 120,
    windowSeconds: 60,
  },
  /**
   * Delivery mutations (T6.06): picked-up, delivered, drop and
   * failed-delivery report share one per-user bucket, the
   * accept/reject bound. A rider finishes a handful of
   * deliveries an hour; 60/15 min absorbs double-taps and
   * flaky-network retries while bounding drop churn (each drop
   * also re-dispatches, writing fresh offers).
   */
  riderDeliveryMutations: {
    bucket: 'riderDeliveryMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Delivery-code verification, route bucket (T6.06): per user
   * across orders. The code is 4 digits, so this is a guessing
   * bound, not a usage bound: a rider verifies a handful of
   * codes an hour and a typo or two per door is already inside
   * 20/15 min. The tighter per-order bound is
   * `deliveryCodeVerifyAttempts` below, enforced in the service
   * where the order id is known, and the database attempt
   * counter (0013) locks verification outright — this bucket is
   * the outer wall, not the only one.
   */
  riderDeliveryCodeVerify: {
    bucket: 'riderDeliveryCodeVerify',
    key: 'user',
    limit: 20,
    windowSeconds: 15 * 60,
  },
  /**
   * Delivery-code verification, per order + rider (T6.06),
   * service-enforced like `consolePasswordChange` because the
   * route guard cannot key on the order id. Five tries per
   * 15 minutes against a 10,000-code space, on top of the
   * database counter that locks the order's verification after
   * the policy bound of wrong codes in its life
   * (`MAX_DELIVERY_CODE_ATTEMPTS`): the bucket slows probing,
   * the counter ends it. `key: 'user'` records the identity
   * half; the service key adds the order id.
   */
  deliveryCodeVerifyAttempts: {
    bucket: 'deliveryCodeVerifyAttempts',
    key: 'user',
    limit: 5,
    windowSeconds: 15 * 60,
  },
  /**
   * Rider money reads (T6.08): balance, earnings and payout
   * lists/detail share one per-user bucket at the profile-read
   * bound — the rider app refreshes the balance after each
   * delivery, and the answer is the caller's own money only.
   */
  riderMoneyReads: { bucket: 'riderMoneyReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Payout requests (T6.08): per user, tighter than the other
   * rider mutations. A rider requests a payout a handful of
   * times a week; each request bundles earnings and answers the
   * balance judgement, so the bucket also bounds probing the
   * available balance and churning open payouts from one
   * account. Idempotent replays spend it too — a retry storm is
   * still a storm.
   */
  riderPayoutRequests: {
    bucket: 'riderPayoutRequests',
    key: 'user',
    limit: 20,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin payout decisions (T6.08): process, reject and COD
   * remittance share one per-user bucket, sized like the other
   * admin decision buckets — a queue worked by hand, not a loop
   * a stolen admin session should move money through.
   */
  adminPayoutMutations: {
    bucket: 'adminPayoutMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin payout reads (T6.08): the queue and detail, at the
   * admin rider-read bound — the answers carry masked account
   * references and rider phone numbers.
   */
  adminPayoutReads: { bucket: 'adminPayoutReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin settlement reads (T6.09): candidates, the queue and
   * detail, at the admin payout-read bound — the answers carry a
   * store's full money breakdown per order.
   */
  adminSettlementReads: {
    bucket: 'adminSettlementReads',
    key: 'user',
    limit: 60,
    windowSeconds: 60,
  },
  /**
   * Admin settlement mutations (T6.09): create, process and fail
   * share one per-user bucket, sized like the admin payout
   * decisions — batches are built by hand, not a loop a stolen
   * admin session should move money through. Idempotent replays
   * spend it too — a retry storm is still a storm.
   */
  adminSettlementMutations: {
    bucket: 'adminSettlementMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Store settlement reads (T6.09): the owner/manager money list
   * and detail, tighter than the general store reads — financial
   * history, refreshed when a batch lands, not polled.
   */
  storeSettlementReads: {
    bucket: 'storeSettlementReads',
    key: 'user',
    limit: 60,
    windowSeconds: 60,
  },
  /**
   * Store sales report (T7.08): owner/manager/staff daily
   * aggregates over up to 366 days, at the settlement-read
   * bound — a dashboard refresh, not a poll, and each call is
   * a range scan a loop must not spin.
   */
  storeReportReads: {
    bucket: 'storeReportReads',
    key: 'user',
    limit: 60,
    windowSeconds: 60,
  },
  /**
   * Admin user reads (T7.01): list/search and detail share one
   * per-user bucket at the admin payout-read bound — tighter than
   * the 120/min queue reads because the list is a phone-suffix
   * search over every account (masked answers, but still an
   * enumeration surface a stolen admin session should not sweep).
   */
  adminUserReads: { bucket: 'adminUserReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin user mutations (T7.01): status suspend/reactivate and
   * anonymise share one per-user bucket at the admin store-decision
   * bound. Anonymisation is irreversible and suspend revokes every
   * session; 30 per 15 minutes is a support desk working by hand,
   * not a loop a stolen admin session should erase accounts
   * through. (The status PATCH predates the bucket — T2.15 left it
   * on the global limit; T7.01 brings it under the same policy as
   * every other admin decision.)
   */
  adminUserMutations: {
    bucket: 'adminUserMutations',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin settings reads (T7.02): the allowlisted list, per admin
   * at the admin-user read bound — a console page load, not a poll.
   */
  adminSettingsReads: { bucket: 'adminSettingsReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin settings mutations (T7.02): one PATCH can flip COD or
   * maintenance platform-wide, so it shares the admin-decision
   * bound (30/15 min per admin) — deliberate toggles by hand,
   * never a loop flapping the platform switch.
   */
  adminSettingsMutations: {
    bucket: 'adminSettingsMutations',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Admin banner reads (T7.03): list and detail, inactive/expired
   * included, per admin at the admin-settings read bound.
   */
  adminBannerReads: { bucket: 'adminBannerReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin banner mutations (T7.03): create/patch/delete share the
   * admin-decision bound (30/15 min per admin) — a banner publishes
   * to every home screen, so writes are deliberate, not a loop.
   */
  adminBannerMutations: {
    bucket: 'adminBannerMutations',
    key: 'user',
    limit: 30,
    windowSeconds: 15 * 60,
  },
  /**
   * Public banner carousel (T7.03): per IP, because shoppers fetch
   * it before login (and the response is cacheable for 30s).
   * 60/min bounds scraping under the global 120/min, like the
   * public category tree.
   */
  publicBanners: { bucket: 'publicBanners', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Admin queue summary (T7.04): the console badges poll this;
   * per admin at the admin-settings read bound — a badge refresh
   * a second is plenty, and the snapshot scans nine queues.
   */
  adminQueueReads: { bucket: 'adminQueueReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin return reads (T7.04): the global returns queue, per
   * admin at the admin queue-read bound (the store queue keeps
   * the wider `returnReads` its staff share).
   */
  adminReturnReads: { bucket: 'adminReturnReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Admin audit reads (T7.05): the whole trail, per admin at
   * the admin-settings read bound. A page is bounded (keyset,
   * limit capped at 100) but payloads are the heaviest read in
   * the console, and a stolen admin session sweeping history
   * should move at console speed, not export speed.
   */
  adminAuditReads: { bucket: 'adminAuditReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Store audit reads (T7.05): the owner/manager trail, per
   * user at the store-settlement read bound — financial
   * history, refreshed when a decision lands, not polled.
   */
  storeAuditReads: { bucket: 'storeAuditReads', key: 'user', limit: 60, windowSeconds: 60 },
  /**
   * Inbox reads (T7.07): list and unread-count share one per-user
   * bucket. The badge count is polled by clients, so the bound is
   * the profile-read 120/min — a refresh a second is plenty —
   * while still bounding a stolen session sweeping the inbox.
   */
  notificationReads: { bucket: 'notificationReads', key: 'user', limit: 120, windowSeconds: 60 },
  /**
   * Inbox read marks (T7.07): mark-one and read-all share one
   * per-user bucket. Clearing a badge is a handful of calls;
   * 60 per 15 minutes bounds a loop churning read state without
   * punishing a user working through a long inbox by hand.
   */
  notificationMutations: {
    bucket: 'notificationMutations',
    key: 'user',
    limit: 60,
    windowSeconds: 15 * 60,
  },
  /**
   * Public support info (T7.09): `GET /app/support` per IP at
   * the app-config bound — read on a help screen, not polled,
   * and briefly cacheable besides.
   */
  publicSupport: { bucket: 'publicSupport', key: 'ip', limit: 300, windowSeconds: 60 },
  /**
   * Order issue reports (T7.09): strict per user. Each report
   * notifies every admin, so the bound is on admin attention,
   * not database load: 10 per hour covers a genuinely bad day
   * (several orders, several categories — the per-order +
   * category + Kathmandu-day dedupe already collapses repeats)
   * while a loop cannot flood every admin inbox. Deduplicated
   * replays spend budget too: the guard runs before the dedupe
   * judgement, and a retry storm is still a storm.
   */
  supportIssueReports: {
    bucket: 'supportIssueReports',
    key: 'user',
    limit: 10,
    windowSeconds: 60 * 60,
  },
} as const satisfies Record<string, RateLimitOptions>;

/** A limit the operator tunes through configuration. */
export type ConfiguredLimit = 'otpRequestCooldown' | 'otpPerPhoneDaily' | 'otpPerIpDaily';
