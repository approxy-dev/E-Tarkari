import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SessionService } from '../src/auth/session.service.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { buildOpenApiDocument } from '../src/openapi/build.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * The role matrix (spec T2.18) — the safety net against broken access control.
 *
 * The matrix is derived from the OpenAPI document generated fresh in this
 * test (`buildOpenApiDocument()`, the same builder `openapi:export` writes
 * to `openapi.json`), so a route added tomorrow is in the matrix tomorrow:
 *
 *   - every operation must carry `x-roles` (`['public']`, `['any']`, or a
 *     non-empty list of roles), and the public operations must match the
 *     explicit allowlist below exactly — a new public route fails here
 *     until someone adds it to the list on purpose;
 *   - for each non-public operation: no token → 401 (the two
 *     `@OptionalAuth()` enrollment routes are the documented exception,
 *     encoded per-operation below), and every role not in `x-roles` → 403;
 *   - an allowed role with an empty body must reach past the guards and
 *     answer the exact status recorded per operation (200/204/404/422 —
 *     never a guard's 401/403). Destructive allowed calls (logout,
 *     logout-all, console logout, DELETE /me, enroll start) run against
 *     disposable users/sessions so the fixtures survive the matrix.
 *
 * Wrong-role is 403 for every current operation, including the id-scoped
 * address routes: `RolesGuard` runs before the service, so the
 * hide-existence 404 (notes §19.5) is what an *allowed* role gets for
 * someone else's id — covered by the T2.15 suite — never what a wrong role
 * gets. If a future route legitimately answers 404 to a wrong role, it
 * goes in `WRONG_ROLE_OVERRIDES` with the reason, not in a blanket accept.
 *
 * Filename: the spec says `test/role-matrix.e2e-spec.ts`, but the repo
 * convention is `*.e2e.test.ts` — the only pattern included by *both*
 * vitest configs, so this suite runs in the plain `test` gate as well as
 * `test:e2e`. The e2e config also accepts `.e2e-spec.ts`; nothing else does.
 *
 * Tokens: with `etarkari_test` reachable, one real user per role is
 * inserted and sessions are minted through `SessionService.issue` (real
 * refresh-token rows, role read from the database — the same issuance the
 * login flows use). Without a database the deny side still runs, minting
 * identically-signed tokens through `TokenService` for synthetic ids: the
 * guards authenticate from the token plus the deny-list and never read
 * the user row, so a guard regression cannot hide behind a skipped suite.
 * The allowed-role and audit-actor sides need real rows and skip cleanly.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const CODE = '123456';
const DUMMY_ID = '00000000-0000-4000-8000-000000000001';

interface Operation {
  method: string;
  path: string;
  roles: string[];
  key: string;
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

function operations(): Operation[] {
  const document = buildOpenApiDocument();
  const ops: Operation[] = [];
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = (item as Record<string, unknown>)[method] as
        { 'x-roles'?: unknown } | undefined;
      if (operation === undefined) continue;
      ops.push({
        method,
        path,
        roles: Array.isArray(operation['x-roles']) ? (operation['x-roles'] as string[]) : [],
        key: `${method.toUpperCase()} ${path}`,
      });
    }
  }
  return ops.sort((a, b) => a.key.localeCompare(b.key));
}

const OPS = operations();
const PUBLIC_OPS = OPS.filter((op) => op.roles.includes('public'));
const NON_PUBLIC_OPS = OPS.filter((op) => !op.roles.includes('public'));

/**
 * Every public operation, spelled out. Adding a public route without
 * updating this list fails the first test — that is the point.
 */
const PUBLIC_ALLOWLIST = [
  'GET /api/v1/app/config',
  // T7.09: the support phone, readable before login like config
  // — a locked-out customer is who needs it.
  'GET /api/v1/app/support',
  // T3.02: confirmed public-purpose imagery for anonymous shoppers.
  // Private purposes answer the same 404 as absent keys on this route.
  'GET /api/v1/uploads/{purpose}/{fileName}',
  // T6.02: a private document fetched with a short-lived signed
  // URL minted for an admin; the signature is the credential, so
  // there is no session — expired/tampered/absent are one 404 and
  // a successful fetch is audited under the minting admin.
  'GET /api/v1/uploads/signed/{purpose}/{fileName}',
  // System default-image library: manifest + allowlisted files,
  // public like catalog imagery (docs/default-images.md).
  'GET /api/v1/default-images',
  'GET /api/v1/default-images/{kind}/{file}',
  // T3.04: anonymous shoppers quote approved stores before login;
  // pending/suspended/closed/missing stores answer the same 404.
  'GET /api/v1/stores/{id}/delivery-quote',
  // T4.01: anonymous shoppers discover approved stores and read the
  // slug profile before login; non-approved stores are absent/404.
  'GET /api/v1/stores',
  'GET /api/v1/stores/{slug}',
  // T8.04: the slug profile by id (banner store targets) and one
  // public offer by id (banner offer targets); non-approved stores
  // and non-public offers are the same 404 as missing.
  'GET /api/v1/stores/by-id/{id}',
  'GET /api/v1/offers/{id}',
  // T4.02: anonymous shoppers browse/search an approved store's
  // catalog and read a public product before login; non-approved
  // stores and inactive/deleted products are the same 404, with no
  // optional-auth widening for anyone.
  'GET /api/v1/stores/{id}/catalog',
  'GET /api/v1/products/{id}',
  // T3.05: anonymous shoppers browse the active category tree;
  // inactive categories and their subtrees are absent from it.
  'GET /api/v1/categories',
  // T7.03: anonymous shoppers see the home-screen carousel before
  // login; inactive/expired/scheduled banners are absent from it.
  'GET /api/v1/banners',
  // T3.06: anonymous shoppers list/read active products of approved
  // stores; a presented credential widens for store access only
  // (inactive/unapproved), decided in the service.
  'GET /api/v1/stores/{id}/products',
  'GET /api/v1/stores/{id}/products/{productId}',
  // T3.07: anonymous shoppers list/read active variants of an active
  // product of an approved store; a presented credential widens for
  // store access only (inactive/unapproved), decided in the service.
  'GET /api/v1/stores/{id}/products/{productId}/variants',
  'GET /api/v1/stores/{id}/products/{productId}/variants/{variantId}',
  // T4.06: anonymous shoppers list a store's approved offers before
  // login; `management=true` widens only for store access, decided
  // in the service (anonymous 401 there).
  'GET /api/v1/stores/{id}/offers',
  'GET /health',
  'GET /ready',
  'POST /api/v1/auth/console/login',
  'POST /api/v1/auth/console/login/totp',
  'POST /api/v1/auth/console/password/reset',
  'POST /api/v1/auth/console/refresh',
  'POST /api/v1/auth/console/register',
  'POST /api/v1/auth/otp/request',
  'POST /api/v1/auth/otp/verify',
  'POST /api/v1/auth/refresh',
  // T8.02: customer web OTP verify + cookie refresh, public like their
  // mobile/console counterparts; the session is the credential.
  'POST /api/v1/auth/web/otp/verify',
  'POST /api/v1/auth/web/refresh',
  // T5.03/T11.05: provider callbacks have no session; the
  // adapter's verification (eSewa signature + status check,
  // Khalti secret-key lookup) is the authentication. Disabled
  // providers refuse 501.
  'POST /api/v1/webhooks/payments/{provider}',
  'GET /api/v1/webhooks/payments/{provider}/return',
  'GET /api/v1/webhooks/payments/esewa/return/failure',
  // T11.06: the eSewa form handoff page. Public because the
  // browser arrives without a session; the query signature over
  // the payment's signed form is the credential — a missing or
  // mismatched signature is refused before anything renders
  // (esewa-handoff.test.ts), like the signed-upload route above.
  // (Added to this allowlist in the T11.10 security pass: the
  // route shipped in T11.06 without the matrix noticing, because
  // the suite had not been re-run against a database since.)
  'GET /api/v1/webhooks/payments/esewa/handoff',
  // T5.08: anonymous shoppers read a public store's reviews
  // before login, reviewer masked; non-approved stores are the
  // same 404, with no management widening for anyone.
  'GET /api/v1/stores/{id}/reviews',
  // Redesign Phase F (0029): the anonymous home feed and synonym
  // search suggestions, public like the banner carousel.
  'GET /api/v1/home/feed',
  'GET /api/v1/home/search-suggestions',
] as const;

/**
 * The `@OptionalAuth()` enrollment routes (notes §19.2): `x-roles` names
 * the console audience, but a request with no session reaches the service,
 * which enforces the enroll token instead. Encoded precisely:
 *  - enroll/start with an empty body reaches the service, which refuses
 *    the missing credential with 401 UNAUTHORIZED;
 *  - enroll/confirm with an empty body never reaches the service — the
 *    validation pipe refuses the missing `code` with 422 first (a
 *    well-shaped body with no credential is 401, asserted separately).
 * A presented session with a wrong role is still the guard's 403.
 */
const OPTIONAL_AUTH_NO_TOKEN: Record<string, { status: number; code: string }> = {
  'POST /api/v1/auth/console/totp/enroll/start': { status: 401, code: 'UNAUTHORIZED' },
  'POST /api/v1/auth/console/totp/enroll/confirm': { status: 422, code: 'VALIDATION_ERROR' },
};

/** Wrong-role answers that are not 403, per operation, with reasons. Currently none — see header. */
const WRONG_ROLE_OVERRIDES: Record<string, number> = {};

/**
 * The exact empty-body answer for one allowed role, per non-public
 * operation. Every non-public operation must appear here (asserted), so a
 * new route cannot join the matrix without someone deciding what an
 * allowed caller with an empty body should see. 422 means the guards
 * passed and the validation pipe refused the body; 404 means the guards
 * passed and the dummy id does not exist for this caller.
 */
const ALLOWED_EMPTY_BODY_STATUS: Record<string, number> = {
  'DELETE /api/v1/me': 204, // disposable customer; the account is deleted
  'DELETE /api/v1/me/addresses/{id}': 404,
  'DELETE /api/v1/me/devices': 422, // pushToken required
  'GET /api/v1/me': 200,
  'GET /api/v1/me/addresses': 200,
  'GET /api/v1/me/addresses/{id}': 404,
  'PATCH /api/v1/admin/users/{id}/status': 422, // status+reason required
  // T7.01 admin user management. The list is a valid first page
  // (200); the dummy user is nobody's (404 on detail); anonymise
  // requires a reason, so validation refuses first (422).
  'GET /api/v1/admin/users': 200,
  'GET /api/v1/admin/users/{id}': 404,
  'POST /api/v1/admin/users/{id}/anonymise': 422,
  // 0035 two-stage rider deletion. Sorted order runs DELETE
  // before GET/POST on /me/deletion-request, so the fixture
  // rider has no pending request yet (404), then reads null
  // (200), then asks (201). Admin queues are valid first reads;
  // approve on the dummy id is 404; every reason-required
  // decision is a validation refusal on an empty body (422).
  'DELETE /api/v1/me/deletion-request': 404,
  'GET /api/v1/me/deletion-request': 200,
  'POST /api/v1/me/deletion-request': 201,
  'GET /api/v1/admin/rider-deletion-requests': 200,
  'POST /api/v1/admin/rider-deletion-requests/{id}/approve': 404,
  'POST /api/v1/admin/rider-deletion-requests/{id}/reject': 422,
  'GET /api/v1/admin/temporary-deleted-riders': 200,
  'POST /api/v1/admin/users/{id}/temporary-delete': 404,
  'POST /api/v1/admin/users/{id}/restore-temporary-delete': 404,
  'POST /api/v1/admin/users/{id}/permanent-delete': 404,
  // T7.02 platform settings. The list is the allowlist (200); an
  // empty PATCH body is a no-op success (200), not a 422.
  'GET /api/v1/admin/settings': 200,
  'PATCH /api/v1/admin/settings': 200,
  // T7.03 banners (admin only). Empty body: validation refuses
  // create/patch (422); the list is a valid first page (200); the
  // dummy banner id does not exist (404) — including DELETE, which
  // removes the row.
  'POST /api/v1/admin/banners': 422,
  'GET /api/v1/admin/banners': 200,
  'GET /api/v1/admin/banners/{id}': 404,
  'PATCH /api/v1/admin/banners/{id}': 422,
  'DELETE /api/v1/admin/banners/{id}': 404,
  // T7.04 approval queues + global returns queue (admin only).
  // Both lists/summary are valid first reads (200).
  'GET /api/v1/admin/queues': 200,
  'GET /api/v1/admin/ops/summary': 200, // T11.07; matrix entry added T11.10
  'GET /api/v1/admin/returns': 200,
  // T7.05 audit browsing: the admin trail is a valid first page
  // (200); the dummy store does not exist for the store trail
  // (404), whichever allowed role the matrix picks.
  'GET /api/v1/admin/audit': 200,
  'GET /api/v1/stores/{id}/audit': 404,
  // T7.07 notification inbox (any role). Empty body: list and
  // unread-count are valid first reads (200), read-all flips
  // nothing and answers its count (200), the dummy notification
  // is nobody's inbox row (404).
  'GET /api/v1/me/notifications': 200,
  'GET /api/v1/me/notifications/unread-count': 200,
  'POST /api/v1/me/notifications/read-all': 200,
  'POST /api/v1/me/notifications/{id}/read': 404,
  // T7.08 reports. No query is the default 30-day range (200)
  // for the two admin reports; the dummy store does not exist
  // for the sales report (404), whichever allowed role the
  // matrix picks.
  'GET /api/v1/admin/reports/overview': 200,
  'GET /api/v1/admin/reports/riders': 200,
  'GET /api/v1/stores/{id}/reports/sales': 404,
  // T7.09 support: empty body, validation refuses first (422)
  // before the dummy order's ownership 404.
  'POST /api/v1/me/orders/{id}/report-issue': 422,
  'PATCH /api/v1/me': 422, // at least one field required
  'PATCH /api/v1/me/addresses/{id}': 422, // at least one field required
  'POST /api/v1/auth/console/logout': 204, // disposable console session
  'POST /api/v1/auth/console/password/change': 422,
  'POST /api/v1/auth/console/totp/enroll/confirm': 422, // code required
  'POST /api/v1/auth/console/totp/enroll/start': 200, // disposable console user
  'POST /api/v1/auth/logout': 204, // disposable session of the fixture user
  'POST /api/v1/auth/web/logout': 204, // disposable customer session (T8.02)
  'POST /api/v1/auth/logout-all': 204, // disposable user
  'POST /api/v1/me/addresses': 422,
  'PUT /api/v1/me/devices': 422,
  // T3.02 uploads (any role; ownership is the service's 404).
  'POST /api/v1/me/uploads': 422, // purpose/contentType/sizeBytes required
  'PUT /api/v1/me/uploads/{id}/content': 404, // dummy id is nobody's grant
  'POST /api/v1/me/uploads/{id}/confirm': 404,
  'GET /api/v1/me/uploads/{id}': 404,
  'GET /api/v1/me/uploads/{id}/download': 404,
  // T3.03 stores. Allowed-role empty body: validation refuses create/
  // patch/staff bodies (422); the dummy store id is nobody's (404).
  'POST /api/v1/stores': 422,
  'GET /api/v1/stores/mine': 200,
  'GET /api/v1/stores/{id}': 404,
  'PATCH /api/v1/stores/{id}': 422,
  'POST /api/v1/stores/{id}/open': 404,
  'POST /api/v1/stores/{id}/close': 404,
  'DELETE /api/v1/stores/{id}': 404,
  'POST /api/v1/stores/{id}/staff': 422,
  'GET /api/v1/stores/{id}/staff': 404,
  'PATCH /api/v1/stores/{id}/staff/{userId}': 422,
  'DELETE /api/v1/stores/{id}/staff/{userId}': 404,
  // T3.04 store config. Allowed-role empty body: validation refuses
  // write bodies (422); the dummy store id is nobody's (404). List
  // reads carry no query, which is a valid first page — the dummy
  // store still 404s (admin existence check; owner/staff ownership).
  'GET /api/v1/stores/{id}/hours': 404,
  'PUT /api/v1/stores/{id}/hours': 422,
  'GET /api/v1/stores/{id}/delivery-tiers': 404,
  'POST /api/v1/stores/{id}/delivery-tiers': 422,
  'GET /api/v1/stores/{id}/delivery-tiers/{tierId}': 404,
  'PATCH /api/v1/stores/{id}/delivery-tiers/{tierId}': 422,
  'DELETE /api/v1/stores/{id}/delivery-tiers/{tierId}': 404,
  'GET /api/v1/stores/{id}/delivery-zones': 404,
  'POST /api/v1/stores/{id}/delivery-zones': 422,
  'GET /api/v1/stores/{id}/delivery-zones/{zoneId}': 404,
  'PATCH /api/v1/stores/{id}/delivery-zones/{zoneId}': 422,
  'DELETE /api/v1/stores/{id}/delivery-zones/{zoneId}': 404,
  // T3.05 categories (admin only). Empty body: validation refuses
  // create/patch (422); the list is a valid first page (200); the
  // dummy category id does not exist (404) — including DELETE, which
  // deactivates rather than removing a row.
  'POST /api/v1/admin/categories': 422,
  'GET /api/v1/admin/categories': 200,
  'GET /api/v1/admin/categories/{id}': 404,
  'PATCH /api/v1/admin/categories/{id}': 422,
  'DELETE /api/v1/admin/categories/{id}': 404,
  // T3.06 products (writes admin/owner/staff; manager split and
  // ownership are the service's). Empty body: validation refuses
  // create/patch (422); the dummy store/product is nobody's (404).
  'POST /api/v1/stores/{id}/products': 422,
  'PATCH /api/v1/stores/{id}/products/{productId}': 422,
  'DELETE /api/v1/stores/{id}/products/{productId}': 404,
  // T3.07 variants (writes admin/owner/staff; manager split and
  // ownership are the service's). Empty body: validation refuses
  // create/patch (422); the dummy store/product/variant is nobody's
  // (404) — including DELETE, which deactivates rather than removing.
  'POST /api/v1/stores/{id}/products/{productId}/variants': 422,
  'PATCH /api/v1/stores/{id}/products/{productId}/variants/{variantId}': 422,
  'DELETE /api/v1/stores/{id}/products/{productId}/variants/{variantId}': 404,
  // T3.08 inventory (reads admin/owner/staff; manager split and
  // ownership are the service's). Empty body: validation refuses
  // movement/threshold bodies (422); the dummy store/product is
  // nobody's (404), including the list/history reads.
  'GET /api/v1/stores/{id}/inventory': 404,
  'GET /api/v1/stores/{id}/inventory/movements': 404,
  'POST /api/v1/stores/{id}/inventory/movements': 422,
  'GET /api/v1/stores/{id}/inventory/{productId}': 404,
  'PATCH /api/v1/stores/{id}/inventory/{productId}': 422,
  // T3.09 batches (reads admin/owner/staff; manager split and
  // ownership are the service's). Empty body: validation refuses
  // create/patch bodies (422); the dummy store/product/batch is
  // nobody's (404), including the list/near-expiry reads and the
  // DELETE-discard.
  'GET /api/v1/stores/{id}/batches/near-expiry': 404,
  'POST /api/v1/stores/{id}/products/{productId}/batches': 422,
  'GET /api/v1/stores/{id}/products/{productId}/batches': 404,
  'GET /api/v1/stores/{id}/products/{productId}/batches/{batchId}': 404,
  'PATCH /api/v1/stores/{id}/products/{productId}/batches/{batchId}': 422,
  'DELETE /api/v1/stores/{id}/products/{productId}/batches/{batchId}': 404,
  // T3.10 admin store approval (admin only). Empty body: the queue
  // list is a valid first page (200); approve accepts an empty body
  // so the dummy store 404s; suspend/close require a reason and
  // commission requires the rate, so validation refuses first (422).
  'GET /api/v1/admin/stores': 200,
  'GET /api/v1/admin/stores/{id}': 404,
  'POST /api/v1/admin/stores/{id}/approve': 404,
  'POST /api/v1/admin/stores/{id}/suspend': 422,
  'POST /api/v1/admin/stores/{id}/close': 422,
  'PATCH /api/v1/admin/stores/{id}/commission': 422,
  // T4.03 favorites (customer only). Empty body: the list is a valid
  // first page (200); the dummy product is not live (404 on PUT);
  // DELETE is idempotent 204 whether or not a row went.
  'GET /api/v1/me/favorites': 200,
  'PUT /api/v1/me/favorites/{productId}': 404,
  'DELETE /api/v1/me/favorites/{productId}': 204,
  // T4.04 cart (customer only). Empty body: the cart read/clear need
  // a storeId query and add/patch need bodies (422); the dummy item
  // id is nobody's line (404 on PATCH-with-body it would also be,
  // but validation answers first).
  'GET /api/v1/me/cart': 422,
  // T8.05 cart list (customer only): a valid empty list (200).
  'GET /api/v1/me/carts': 200,
  'POST /api/v1/me/cart/items': 422,
  'PATCH /api/v1/me/cart/items/{id}': 422,
  'DELETE /api/v1/me/cart/items/{id}': 404,
  'DELETE /api/v1/me/cart': 422,
  // T4.05 checkout quote (customer only). Empty body: the quote
  // needs a store, a selection and a point (422).
  'POST /api/v1/me/checkout/quote': 422,
  // T4.06 offers. Allowed-role empty body: validation refuses
  // create/patch bodies (422); the dummy store/offer is nobody's
  // (404) — including DELETE-deactivate and the admin decisions,
  // whose bodies may be empty.
  'POST /api/v1/stores/{id}/offers': 422,
  'GET /api/v1/stores/{id}/offers/{offerId}': 404,
  'PATCH /api/v1/stores/{id}/offers/{offerId}': 422,
  'DELETE /api/v1/stores/{id}/offers/{offerId}': 404,
  'POST /api/v1/admin/offers': 422,
  'GET /api/v1/admin/offers': 200,
  'GET /api/v1/admin/offers/{id}': 404,
  'PATCH /api/v1/admin/offers/{id}': 422,
  'DELETE /api/v1/admin/offers/{id}': 404,
  'POST /api/v1/admin/offers/{id}/approve': 404,
  'POST /api/v1/admin/offers/{id}/reject': 404,
  // T4.07 order placement (customer only). Empty body and no
  // Idempotency-Key: validation refuses before any state is read.
  'POST /api/v1/me/orders': 422,
  // T4.08 customer order reads + cancel (customer only). The list
  // is a valid first page (200); the dummy order is nobody's
  // (404 on detail); cancel's empty body lacks the required
  // reason, so validation refuses first (422).
  'GET /api/v1/me/orders': 200,
  'GET /api/v1/me/orders/{id}': 404,
  // T6.07 live tracking (customer only): the dummy order is
  // nobody's (404), like the detail.
  'GET /api/v1/me/orders/{id}/tracking': 404,
  'POST /api/v1/me/orders/{id}/cancel': 422,
  // T4.09 store order operations (admin/owner/staff; the
  // manager/staff split and ownership are the service's). Empty
  // body: the dummy store/order is nobody's (404 on the reads
  // and the body-less transitions); reject and weigh need
  // bodies, so validation refuses first (422).
  'GET /api/v1/stores/{id}/orders': 404,
  'GET /api/v1/stores/{id}/orders/{orderId}': 404,
  'POST /api/v1/stores/{id}/orders/{orderId}/accept': 404,
  'POST /api/v1/stores/{id}/orders/{orderId}/reject': 422,
  'POST /api/v1/stores/{id}/orders/{orderId}/preparing': 404,
  'POST /api/v1/stores/{id}/orders/{orderId}/ready': 404,
  'PATCH /api/v1/stores/{id}/orders/{orderId}/items/{itemId}': 422,
  // T5.02 payment initiation (customer only). Empty body: the
  // method is required, so validation refuses first (422); the
  // dummy order is nobody's (404 on the attempts list).
  'POST /api/v1/me/orders/{id}/payments': 422,
  'GET /api/v1/me/orders/{id}/payments': 404,
  // T5.04 wallet (customer only). The read is a valid first
  // page (200 — balance 0.00, empty ledger, nothing created);
  // top-up's empty body lacks amount and method (422).
  'GET /api/v1/me/wallet': 200,
  'POST /api/v1/me/wallet/topup': 422,
  // T5.05 admin refunds. The queue is a valid first page (200);
  // the dummy refund is nobody's (404 on detail and process);
  // fail's empty body lacks the required reason (422).
  'GET /api/v1/admin/refunds': 200,
  'GET /api/v1/admin/refunds/{id}': 404,
  'POST /api/v1/admin/refunds/{id}/process': 404,
  'POST /api/v1/admin/refunds/{id}/fail': 422,
  // T5.06 returns. Customer: empty claim body is a validation
  // refusal (422), the list is a valid first page (200), the
  // dummy return is nobody's (404). Store: the dummy store is
  // nobody's (404 on queue/detail and the body-less walk);
  // approve's body may be empty (404), reject needs a reason
  // (422).
  'POST /api/v1/me/orders/{id}/returns': 422,
  'GET /api/v1/me/returns': 200,
  'GET /api/v1/me/returns/{id}': 404,
  'GET /api/v1/stores/{id}/returns': 404,
  'GET /api/v1/stores/{id}/returns/{returnId}': 404,
  'POST /api/v1/stores/{id}/returns/{returnId}/approve': 404,
  'POST /api/v1/stores/{id}/returns/{returnId}/reject': 422,
  'POST /api/v1/stores/{id}/returns/{returnId}/schedule-pickup': 404,
  'POST /api/v1/stores/{id}/returns/{returnId}/receive': 404,
  'POST /api/v1/stores/{id}/returns/{returnId}/complete': 404,
  // T5.07 reorder (customer only). No body is the whole request;
  // the dummy order is nobody's (404).
  'POST /api/v1/me/orders/{id}/reorder': 404,
  // T5.08 reviews (customer only). Empty body: storeRating is
  // required, so validation refuses first (422); the list is a
  // valid first page (200).
  'POST /api/v1/me/orders/{id}/review': 422,
  'GET /api/v1/me/reviews': 200,
  // T5.09 admin payments report. No query is the default
  // 30-day range (200).
  'GET /api/v1/admin/reports/payments': 200,
  // T6.01 rider onboarding (rider only). The matrix rider has not
  // onboarded: empty onboard/patch bodies are validation refusals
  // (422), the profile read is the not-onboarded 404, and the
  // document attach's empty body lacks the upload id (422).
  'POST /api/v1/me/rider': 422,
  'GET /api/v1/me/rider': 404,
  'PATCH /api/v1/me/rider': 422,
  'PUT /api/v1/me/rider/documents/{docType}': 422,
  // T6.02 admin KYC review (admin only). Empty body: the queue is
  // a valid first page (200); approve accepts an empty body so the
  // dummy rider 404s; reject/document-review/commission require
  // bodies, so validation refuses first (422). The dummy docType
  // segment is a uuid, not a document type, but the body check
  // answers before the service judges it.
  'GET /api/v1/admin/riders': 200,
  'GET /api/v1/admin/riders/{id}': 404,
  'POST /api/v1/admin/riders/{id}/kyc/approve': 404,
  'POST /api/v1/admin/riders/{id}/kyc/reject': 422,
  'PATCH /api/v1/admin/riders/{id}/documents/{docType}': 422,
  'PATCH /api/v1/admin/riders/{id}/commission': 422,
  // T6.03 availability + location (rider only). The matrix rider
  // has not onboarded: online/offline accept an empty body and
  // answer the not-onboarded 404; a location ping's empty body
  // lacks the coordinates (422).
  'POST /api/v1/me/rider/online': 404,
  'POST /api/v1/me/rider/offline': 404,
  'POST /api/v1/me/rider/location': 422,
  // T6.04 dispatch. The matrix rider has not onboarded, so the
  // offer list and accept/reject answer the not-onboarded 404;
  // the admin assign's empty body lacks the rider id (422).
  'GET /api/v1/me/rider/assignments': 404,
  'POST /api/v1/me/rider/assignments/{id}/accept': 404,
  'POST /api/v1/me/rider/assignments/{id}/reject': 404,
  'POST /api/v1/admin/orders/{id}/assign': 422,
  // T6.05 pull listing. The matrix rider has not onboarded, so
  // the list and the claim answer the not-onboarded 404.
  'GET /api/v1/me/rider/available-orders': 404,
  'POST /api/v1/me/rider/available-orders/{orderId}/claim': 404,
  // T6.06 delivery execution. The matrix rider has not
  // onboarded: current/picked-up/delivered/drop answer the
  // not-onboarded 404 (drop's empty body is valid); verify-code
  // and failed require bodies, so validation refuses first
  // (422). The confirm's empty body is valid and the dummy
  // store is nobody's (404).
  'GET /api/v1/me/rider/orders/current': 404,
  'POST /api/v1/me/rider/orders/{id}/picked-up': 404,
  'POST /api/v1/me/rider/orders/{id}/verify-code': 422,
  'POST /api/v1/me/rider/orders/{id}/delivered': 404,
  'POST /api/v1/me/rider/orders/{id}/drop': 404,
  'POST /api/v1/me/rider/orders/{id}/failed': 422,
  'POST /api/v1/stores/{id}/orders/{orderId}/failed-delivery/confirm': 404,
  // T6.08 rider money. The matrix rider has not onboarded, so
  // balance/earnings/payout reads answer the not-onboarded 404
  // and the payout request's empty body is a validation refusal
  // (422). Admin: the queue is a valid first page (200), the
  // dummy payout 404s on detail/process (process accepts an
  // empty body), reject and remittance require bodies (422).
  'GET /api/v1/me/rider/balance': 404,
  'GET /api/v1/me/rider/earnings': 404,
  'POST /api/v1/me/rider/payouts': 422,
  'GET /api/v1/me/rider/payouts': 404,
  'GET /api/v1/me/rider/payouts/{id}': 404,
  // Redesign Phase F: registration draft flow (empty draft save is
  // a valid partial save), packages, COD ledger/deposits. The
  // matrix rider has no profile/draft, hence the 404s.
  'GET /api/v1/me/rider/registration': 404,
  'PUT /api/v1/me/rider/registration/draft': 200,
  'PUT /api/v1/me/rider/registration/documents/{docType}': 422,
  'POST /api/v1/me/rider/registration/submit': 404,
  'POST /api/v1/me/rider/registration/resubmit': 404,
  'GET /api/v1/me/rider/packages/available': 404,
  'POST /api/v1/me/rider/packages/{orderId}/reserve': 404,
  'POST /api/v1/me/rider/packages/{orderId}/confirm': 404,
  'DELETE /api/v1/me/rider/packages/{orderId}/reservation': 404,
  'GET /api/v1/me/rider/cod-ledger': 404,
  'POST /api/v1/me/rider/cod-deposits': 422,
  // Redesign Phase F: Rider Admin + flash deals (admin).
  'GET /api/v1/admin/rider-admin/riders': 200,
  'GET /api/v1/admin/rider-admin/riders/{id}': 404,
  'POST /api/v1/admin/rider-admin/riders/{id}/reveal-identity': 422,
  'GET /api/v1/admin/rider-admin/cod-deposits': 200,
  'POST /api/v1/admin/rider-admin/cod-deposits/{id}/confirm': 404,
  'POST /api/v1/admin/rider-admin/cod-deposits/{id}/reject': 422,
  'GET /api/v1/admin/rider-admin/commission-rules': 200,
  'POST /api/v1/admin/rider-admin/commission-rules': 422,
  'PATCH /api/v1/admin/rider-admin/commission-rules/{id}': 422,
  'GET /api/v1/admin/flash-deals': 200,
  'POST /api/v1/admin/flash-deals': 422,
  'GET /api/v1/admin/rider-payouts': 200,
  'GET /api/v1/admin/rider-payouts/{id}': 404,
  'POST /api/v1/admin/rider-payouts/{id}/process': 404,
  'POST /api/v1/admin/rider-payouts/{id}/reject': 422,
  'POST /api/v1/admin/riders/{id}/cod-remittance': 422,
  // T6.09 store settlement. Admin: candidates without a storeId
  // and create/fail with empty bodies are validation refusals
  // (422), the queue is a valid first page (200), the dummy
  // settlement 404s on detail/process (process accepts an empty
  // body). Store reads: the dummy store is nobody's, so admin,
  // owner and staff all answer the ownership/store 404 — plain
  // staff's financial 403 needs a real store (the e2e proves it).
  'GET /api/v1/admin/settlements/candidates': 422,
  'POST /api/v1/admin/settlements': 422,
  'GET /api/v1/admin/settlements': 200,
  'GET /api/v1/admin/settlements/{id}': 404,
  'POST /api/v1/admin/settlements/{id}/process': 404,
  'POST /api/v1/admin/settlements/{id}/fail': 422,
  'GET /api/v1/stores/{id}/settlements': 404,
  'GET /api/v1/stores/{id}/settlements/{settlementId}': 404,
};

/** Operations whose allowed call destroys its session/account: run them on throwaway fixtures. */
const DISPOSABLE_ALLOWED = new Set([
  'DELETE /api/v1/me',
  'POST /api/v1/auth/console/logout',
  'POST /api/v1/auth/console/totp/enroll/start',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/logout-all',
  'POST /api/v1/auth/web/logout',
]);

function allowedRoles(op: Operation): UserRole[] {
  return op.roles.includes('any') ? [...USER_ROLES] : (op.roles as UserRole[]);
}

function urlFor(op: Operation): string {
  return op.path.replace(/\{[^}]+\}/g, DUMMY_ID);
}

describe('role matrix (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb | undefined;
  let sessions: SessionService;
  let tokens: TokenService;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  /** One bearer token per role (real session with a DB, signed-only without). */
  const roleTokens = new Map<UserRole, string>();
  const roleUserIds = new Map<UserRole, string>();
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.100.${(ipCounter % 250) + 1}`;
  }

  /** One matrix call: empty body, its own source IP so rate limits never decide the answer. */
  function call(op: Operation, token?: string) {
    const req = request(app.getHttpServer())
      [op.method as 'get'](urlFor(op))
      .set('X-Forwarded-For', nextIp());
    if (token !== undefined) req.set('Authorization', `Bearer ${token}`);
    return req.send({});
  }

  async function makeUser(role: UserRole): Promise<{ id: string; token: string }> {
    if (!available || helper === undefined) {
      const id = randomUUID();
      const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
      return { id, token };
    }
    const id = await insertUser(helper, { role });
    createdUsers.push(id);
    const pair = await sessions.issue(id, {
      client: role === 'customer' || role === 'rider' ? 'mobile' : 'web',
      ip: '198.51.100.1',
    });
    return { id, token: pair.accessToken };
  }

  beforeAll(async () => {
    if (available) helper = openTestDb();

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = available
      ? testDatabaseUrl
      : 'postgres://app_backend:app_backend_dev_pw@127.0.0.1:1/etarkari_test';
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 11).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    // The way main.ts applies TRUST_PROXY_HOPS, so each call's
    // X-Forwarded-For is its source IP for the rate limiters.
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    await app.init();

    sessions = app.get(SessionService);
    tokens = app.get(TokenService);

    for (const role of USER_ROLES) {
      const user = await makeUser(role);
      roleTokens.set(role, user.token);
      roleUserIds.set(role, user.id);
    }
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      for (const id of createdUsers) {
        await helper
          .query('DELETE FROM refresh_tokens WHERE user_id = $1', [id])
          .catch(() => undefined);
        await helper
          .query('DELETE FROM device_tokens WHERE user_id = $1', [id])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('every operation declares a well-formed x-roles', () => {
    expect(OPS.length).toBeGreaterThan(0);
    for (const op of OPS) {
      expect(op.roles.length, `${op.key} has no x-roles`).toBeGreaterThan(0);
      const isPublic = op.roles.length === 1 && op.roles[0] === 'public';
      const isAny = op.roles.length === 1 && op.roles[0] === 'any';
      const isRoleList = op.roles.every((role) => (USER_ROLES as readonly string[]).includes(role));
      expect(isPublic || isAny || isRoleList, `${op.key} x-roles=${JSON.stringify(op.roles)}`).toBe(
        true,
      );
    }
  });

  it('the public operations are exactly the allowlist', () => {
    expect(PUBLIC_OPS.map((op) => op.key).sort()).toEqual([...PUBLIC_ALLOWLIST].sort());
  });

  it('the expectation tables cover exactly the non-public operations', () => {
    expect(Object.keys(ALLOWED_EMPTY_BODY_STATUS).sort()).toEqual(
      NON_PUBLIC_OPS.map((op) => op.key).sort(),
    );
    for (const key of Object.keys(WRONG_ROLE_OVERRIDES)) {
      expect(NON_PUBLIC_OPS.map((op) => op.key)).toContain(key);
    }
    for (const key of Object.keys(OPTIONAL_AUTH_NO_TOKEN)) {
      expect(NON_PUBLIC_OPS.map((op) => op.key)).toContain(key);
    }
  });

  for (const op of NON_PUBLIC_OPS) {
    const optional = OPTIONAL_AUTH_NO_TOKEN[op.key];
    it(`${op.key} without a token answers ${optional?.status ?? 401}`, async () => {
      const res = await call(op);
      expect(res.status).toBe(optional?.status ?? 401);
      expect(res.body.code).toBe(optional?.code ?? 'UNAUTHORIZED');
    });

    for (const role of USER_ROLES) {
      if (allowedRoles(op).includes(role)) continue;
      it(`${op.key} with role ${role} answers ${WRONG_ROLE_OVERRIDES[op.key] ?? 403}`, async () => {
        const res = await call(op, roleTokens.get(role));
        expect(res.status).toBe(WRONG_ROLE_OVERRIDES[op.key] ?? 403);
        expect(res.body.code).toBe('FORBIDDEN');
      });
    }
  }

  it('enroll/confirm with a well-shaped body but no credential answers 401 from the service', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/console/totp/enroll/confirm')
      .set('X-Forwarded-For', nextIp())
      .send({ code: CODE });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  describeDb('allowed roles reach past the guards', () => {
    // Every allowed role, not just the first: an `any` route that quietly
    // became admin-only, or a console route that dropped store_staff,
    // must fail here even though no wrong-role call exists to catch it.
    for (const op of NON_PUBLIC_OPS) {
      for (const role of allowedRoles(op)) {
        it(`${op.key} with allowed role ${role} answers ${ALLOWED_EMPTY_BODY_STATUS[op.key]}`, async () => {
          let token = roleTokens.get(role) as string;
          if (DISPOSABLE_ALLOWED.has(op.key)) {
            // A throwaway user of the same role (or, for logout, a throwaway
            // session of the fixture user) so the matrix fixtures survive.
            if (op.key === 'POST /api/v1/auth/logout') {
              const pair = await sessions.issue(roleUserIds.get(role) as string, {
                client: 'mobile',
                ip: '198.51.100.1',
              });
              token = pair.accessToken;
            } else {
              token = (await makeUser(role)).token;
            }
          }
          const res = await call(op, token);
          expect(res.status).toBe(ALLOWED_EMPTY_BODY_STATUS[op.key]);
          expect(res.body?.code).not.toBe('UNAUTHORIZED');
          expect(res.body?.code).not.toBe('FORBIDDEN');
        });
      }
    }
  });

  describeDb('audit actor and secret-free auth events', () => {
    it('a status change through the API audits the acting admin, never null', async () => {
      const db = helper as TestDb;
      const adminId = roleUserIds.get('admin') as string;
      const target = await makeUser('customer');

      const res = await request(app.getHttpServer())
        .patch(`/api/v1/admin/users/${target.id}/status`)
        .set('Authorization', `Bearer ${roleTokens.get('admin')}`)
        .set('X-Forwarded-For', nextIp())
        .send({ status: 'suspended', reason: 'Role-matrix audit check' });
      expect(res.status).toBe(200);

      const rows = await db.query<{
        actor_user_id: string | null;
        old_data: { status?: string } | null;
        new_data: { status?: string; reason?: string } | null;
        ip: string | null;
      }>(
        `SELECT actor_user_id, old_data, new_data, host(ip_address) AS ip
           FROM audit_logs
          WHERE entity_id = $1 AND action = 'user.status_change'`,
        [target.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.actor_user_id).toBe(adminId);
      expect(rows[0]?.old_data).toEqual({ status: 'active' });
      expect(rows[0]?.new_data?.status).toBe('suspended');
      expect(rows[0]?.new_data?.reason).toBe('Role-matrix audit check');
      expect(rows[0]?.ip).not.toBeNull();
    });

    it('a wrong console password audits login_failed without the password', async () => {
      const db = helper as TestDb;
      const phone = uniquePhone();
      phones.push(phone);
      const id = await insertUser(db, { phone, role: 'store_owner' });
      createdUsers.push(id);
      const realPassword = 'Correct-Horse-Battery-9!';
      const wrongPassword = 'Wrong-Donkey-Battery-9!';
      await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
        await new PasswordService().hash(realPassword),
        id,
      ]);

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/console/login')
        .set('X-Forwarded-For', nextIp())
        .send({ identifier: phone, password: wrongPassword });
      expect(res.status).toBe(401);

      const rows = await db.query<{
        actor_user_id: string | null;
        old_data: unknown;
        new_data: unknown;
        ip: string | null;
      }>(
        `SELECT actor_user_id, old_data, new_data, host(ip_address) AS ip
           FROM audit_logs
          WHERE entity_id = $1 AND action = 'auth.login_failed'`,
        [id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.actor_user_id).toBe(id);
      expect(rows[0]?.ip).not.toBeNull();
      const serialized = JSON.stringify(rows[0]);
      expect(serialized).not.toContain(wrongPassword);
      expect(serialized).not.toContain(realPassword);
    });

    it('a suspended mobile login audits login_blocked without the OTP code', async () => {
      const db = helper as TestDb;
      const phone = uniquePhone();
      phones.push(phone);
      const id = await insertUser(db, { phone, role: 'customer', status: 'active' });
      createdUsers.push(id);

      // Issue the code while active, then suspend (the request endpoint
      // suppresses sends to suspended accounts — T2.12).
      const requested = await request(app.getHttpServer())
        .post('/api/v1/auth/otp/request')
        .set('X-Forwarded-For', nextIp())
        .send({ phone, purpose: 'login' });
      expect(requested.status).toBe(200);
      await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [id]);

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', nextIp())
        .send({ phone, purpose: 'login', code: CODE });
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');

      const rows = await db.query<{ actor_user_id: string | null; new_data: unknown }>(
        `SELECT actor_user_id, new_data FROM audit_logs
          WHERE entity_id = $1 AND action = 'auth.login_blocked'`,
        [id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.actor_user_id).toBe(id);
      expect(rows[0]?.new_data).toMatchObject({ reason: 'suspended', client: 'mobile' });
      expect(JSON.stringify(rows[0]?.new_data)).not.toContain(CODE);
    });
  });
});
