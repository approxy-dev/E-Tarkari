import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { registerAppConfigPaths } from './paths/app-config.paths.js';
import { registerHealthPaths } from './paths/health.paths.js';
import { registerMobileAuthPaths } from './paths/mobile-auth.paths.js';
import { registerConsoleAuthPaths } from './paths/console-auth.paths.js';
import { registerWebAuthPaths } from './paths/web-auth.paths.js';
import { registerUsersPaths } from './paths/users.paths.js';
import { registerAddressesPaths } from './paths/addresses.paths.js';
import { registerDevicesPaths } from './paths/devices.paths.js';
import { registerUploadsPaths } from './paths/uploads.paths.js';
import { registerDefaultImagesPaths } from './paths/default-images.paths.js';
import { registerStoreConfigPaths } from './paths/store-config.paths.js';
import { registerStoresPaths } from './paths/stores.paths.js';
import { registerStoreDiscoveryPaths } from './paths/store-discovery.paths.js';
import { registerCategoriesPaths } from './paths/categories.paths.js';
import { registerProductsPaths } from './paths/products.paths.js';
import { registerVariantsPaths } from './paths/variants.paths.js';
import { registerCatalogPaths } from './paths/catalog.paths.js';
import { registerInventoryPaths } from './paths/inventory.paths.js';
import { registerBatchPaths } from './paths/batches.paths.js';
import { registerAdminRidersPaths } from './paths/admin-riders.paths.js';
import { registerAdminQueuesPaths } from './paths/admin-queues.paths.js';
import { registerOpsPaths } from './paths/ops.paths.js';
import { registerAuditPaths } from './paths/audit.paths.js';
import { registerNotificationsPaths } from './paths/notifications.paths.js';
import { registerSupportPaths } from './paths/support.paths.js';
import { registerAdminSettingsPaths } from './paths/admin-settings.paths.js';
import { registerBannersPaths } from './paths/banners.paths.js';
import { registerAdminStoresPaths } from './paths/admin-stores.paths.js';
import { registerFavoritesPaths } from './paths/favorites.paths.js';
import { registerCartPaths } from './paths/cart.paths.js';
import { registerCheckoutPaths } from './paths/checkout.paths.js';
import { registerOffersPaths } from './paths/offers.paths.js';
import { registerOrdersPaths, registerStoreOrderPaths } from './paths/orders.paths.js';
import { registerPaymentsPaths } from './paths/payments.paths.js';
import { registerRefundsPaths } from './paths/refunds.paths.js';
import { registerPaymentsReportPaths } from './paths/payments-report.paths.js';
import { registerReportsPaths } from './paths/reports.paths.js';
import { registerReturnsPaths } from './paths/returns.paths.js';
import { registerReviewsPaths } from './paths/reviews.paths.js';
import { registerDeliveryPaths } from './paths/delivery.paths.js';
import { registerDispatchPaths } from './paths/dispatch.paths.js';
import { registerRiderPaths } from './paths/rider.paths.js';
import { registerRedesignPaths } from './paths/redesign.paths.js';
import { registerRiderMoneyPaths } from './paths/rider-money.paths.js';
import { registerSettlementPaths } from './paths/settlement.paths.js';
import { registry } from './registry.js';
import { ERROR_CODE_TABLE } from './schemas/common.schema.js';
import { enrichOpenApiDocument } from './examples.js';
// Importing these modules is what registers their schemas in the one registry.
import './schemas/app-config.schema.js';
import './schemas/common.schema.js';
import './schemas/health.schema.js';
import './schemas/mobile-auth.schema.js';
import './schemas/console-auth.schema.js';
import './schemas/web-auth.schema.js';
import './schemas/users.schema.js';
import './schemas/addresses.schema.js';
import './schemas/devices.schema.js';
import './schemas/uploads.schema.js';
import './schemas/stores.schema.js';
import './schemas/store-config.schema.js';
import './schemas/store-discovery.schema.js';
import './schemas/categories.schema.js';
import './schemas/banners.schema.js';
import './schemas/products.schema.js';
import './schemas/variants.schema.js';
import './schemas/catalog.schema.js';
import './schemas/inventory.schema.js';
import './schemas/batches.schema.js';
import './schemas/favorites.schema.js';
import './schemas/cart.schema.js';
import './schemas/checkout.schema.js';
import './schemas/offers.schema.js';
import './schemas/orders.schema.js';
import './schemas/payments.schema.js';
import './schemas/wallet.schema.js';
import './schemas/refunds.schema.js';
import './schemas/payments-report.schema.js';
import './schemas/reports.schema.js';
import './schemas/returns.schema.js';
import './schemas/reviews.schema.js';
import './schemas/rider.schema.js';
import './schemas/settlement.schema.js';
import './schemas/admin-settings.schema.js';
import './schemas/admin-queues.schema.js';
import './schemas/audit.schema.js';
import './schemas/notifications.schema.js';
import './schemas/support.schema.js';

/**
 * Builds the OpenAPI document from the Zod schemas.
 *
 * See ADR 0005: the schema a request is validated against and the schema the
 * document describes are the same object, so the document cannot drift from the
 * behaviour. What the schemas cannot know is *which* routes exist; that is
 * checked against the real Nest graph by `documentAndVerify` in `verify.ts`.
 */

export const OPENAPI_INFO = {
  title: 'E-Tarkari API',
  version: '0.1.0',
  description: [
    'REST API for the E-Tarkari customer app, rider app, admin/store console and web store.',
    '',
    'Errors always use one envelope: `{ statusCode, code, messageKey, params?, requestId }`.',
    'The status code is derived from the code, so the two cannot disagree. Clients should',
    'switch on `code` and render text from their own dictionary in English or Nepali.',
    '',
    'Every operation carries an illustrative example generated from its schema',
    '(T7.10): values are placeholders, not real data — request examples show the',
    'required fields only, response examples show the full shape.',
  ].join('\n'),
} as const;

/**
 * Whether the path registrations have run.
 *
 * There is exactly one registry (ADR 0005), so registering twice would append a
 * duplicate definition for every path. The generator would still emit the same
 * document — later duplicates win — but the definitions array would grow with
 * every call, and the export script plus a test in the same process would
 * accumulate them silently. A flag is cheaper than reasoning about that.
 */
let pathsRegistered = false;

function ensurePathsRegistered(): void {
  if (pathsRegistered) return;
  registerHealthPaths(registry);
  registerAppConfigPaths(registry);
  registerMobileAuthPaths(registry);
  registerConsoleAuthPaths(registry);
  registerWebAuthPaths(registry);
  registerUsersPaths(registry);
  registerAddressesPaths(registry);
  registerDevicesPaths(registry);
  registerUploadsPaths(registry);
  registerDefaultImagesPaths(registry);
  registerStoresPaths(registry);
  registerStoreConfigPaths(registry);
  registerStoreDiscoveryPaths(registry);
  registerCategoriesPaths(registry);
  registerProductsPaths(registry);
  registerVariantsPaths(registry);
  registerCatalogPaths(registry);
  registerInventoryPaths(registry);
  registerBatchPaths(registry);
  registerAdminStoresPaths(registry);
  registerAdminRidersPaths(registry);
  registerFavoritesPaths(registry);
  registerCartPaths(registry);
  registerCheckoutPaths(registry);
  registerOffersPaths(registry);
  registerOrdersPaths(registry);
  registerStoreOrderPaths(registry);
  registerPaymentsPaths(registry);
  registerRefundsPaths(registry);
  registerPaymentsReportPaths(registry);
  registerReportsPaths(registry);
  registerReturnsPaths(registry);
  registerReviewsPaths(registry);
  registerRiderPaths(registry);
  registerDispatchPaths(registry);
  registerDeliveryPaths(registry);
  registerRiderMoneyPaths(registry);
  registerSettlementPaths(registry);
  registerAdminSettingsPaths(registry);
  registerAdminQueuesPaths(registry);
  registerOpsPaths(registry);
  registerBannersPaths(registry);
  registerAuditPaths(registry);
  registerNotificationsPaths(registry);
  registerSupportPaths(registry);
  registerRedesignPaths(registry);
  pathsRegistered = true;
}

/**
 * The document's type, taken from the generator rather than hardcoded.
 *
 * The library does not export the `OpenAPIObject` interface, and re-declaring it
 * here would be a second source of truth that silently diverges on the next
 * upgrade. `ReturnType` cannot be used directly on the method, so it is derived
 * from an instantiated generator.
 */
type Generator = InstanceType<typeof OpenApiGeneratorV31>;
export type OpenApiDocument = ReturnType<Generator['generateDocument']>;

/** Generates the document. Calling it twice returns equal output. */
export function buildOpenApiDocument(): OpenApiDocument {
  ensurePathsRegistered();

  // `openapi` is pinned to 3.1.0 so the generator picks its 3.1 schema
  // specifics. `x-error-status` is machinery a generated client needs and
  // cannot recover from prose, so it is published as an extension.
  const document = new OpenApiGeneratorV31(registry.definitions, {
    sortComponents: 'alphabetically',
  }).generateDocument({
    openapi: '3.1.0',
    info: { ...OPENAPI_INFO },
    servers: [{ url: '/', description: 'This host' }],
    tags: [
      { name: 'health', description: 'Liveness and readiness. No authentication.' },
      { name: 'app', description: 'Client startup configuration. No authentication.' },
      { name: 'users', description: 'The signed-in user’s profile and account deletion.' },
      { name: 'addresses', description: 'The customer address book.' },
      { name: 'devices', description: 'Push-token registration for the signed-in user.' },
      { name: 'notifications', description: 'The signed-in user’s notification inbox.' },
      { name: 'uploads', description: 'Object-storage upload grants and public files.' },
      {
        name: 'default-images',
        description: 'System default-image library owners pick from by item name.',
      },
      { name: 'stores', description: 'Store lifecycle, staff provisioning and operations config.' },
      { name: 'admin', description: 'Platform administration.' },
      { name: 'categories', description: 'The public category tree.' },
      { name: 'products', description: 'Store catalog products and the public shelf.' },
      { name: 'inventory', description: 'Store stock positions, movements and thresholds.' },
      { name: 'batches', description: 'Store stock batches: receiving, expiry and near-expiry.' },
      { name: 'favorites', description: 'The customer’s saved products, price/stock current.' },
      { name: 'offers', description: 'Store and platform offers, approval and the public list.' },
      { name: 'riders', description: 'Rider onboarding, KYC profile and documents.' },
      { name: 'orders', description: 'Customer, store and rider order operations.' },
      { name: 'payments', description: 'Order payments, wallet, refunds and payment reports.' },
      { name: 'returns', description: 'Return claims and their store-side review.' },
      { name: 'reviews', description: 'Customer reviews of delivered orders.' },
      { name: 'reports', description: 'Admin and store aggregate reports.' },
      { name: 'banners', description: 'The public home-screen banner carousel.' },
      { name: 'cart', description: 'The customer’s cart, one active cart per store.' },
      { name: 'checkout', description: 'Advisory checkout quotes and order placement.' },
      {
        name: 'auth',
        description: 'Customer/rider OTP authentication and console password/TOTP authentication.',
      },
    ],
    'x-error-status': ERROR_CODE_TABLE,
  });
  // Descriptions/examples are metadata layered over the generated
  // document (T7.10); enriching here keeps openapi.json, Swagger and the
  // boot-time verification reading the same enriched copy.
  return enrichOpenApiDocument(document);
}
