import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AppConfig, ConfigModule } from './config/config.module.js';
import { DbModule } from './db/db.module.js';
import { NotificationsModule } from './common/notifications/notifications.module.js';
import { CacheModule } from './cache/cache.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { PublicConfigModule } from './modules/app-config/public-config.module.js';
import { buildLoggerConfig } from './common/logging/logger.config.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { RateLimitGuard } from './common/guards/rate-limit.guard.js';
import { CryptoModule } from './crypto/crypto.module.js';
import { SmsModule } from './sms/sms.module.js';
import { SessionModule } from './auth/session.module.js';
import { MobileAuthModule } from './auth/mobile-auth.module.js';
import { ConsoleAuthModule } from './auth/console-auth.module.js';
import { WebAuthModule } from './auth/web-auth.module.js';
import { OwnershipModule } from './modules/ownership/ownership.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { AddressesModule } from './modules/addresses/addresses.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { DevicesModule } from './modules/devices/devices.module.js';
import { NotificationsInboxModule } from './modules/notifications/notifications.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { UploadsModule } from './modules/uploads/uploads.module.js';
import { DefaultImagesModule } from './modules/default-images/default-images.module.js';
import { StoresModule } from './modules/stores/stores.module.js';
import { CategoriesModule } from './modules/categories/categories.module.js';
import { BannersModule } from './modules/banners/banners.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { BatchesModule } from './modules/batches/batches.module.js';
import { FavoritesModule } from './modules/favorites/favorites.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { OffersModule } from './modules/offers/offers.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ReturnsModule } from './modules/returns/returns.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { RidersModule } from './modules/riders/riders.module.js';
import { HomeFeedModule } from './modules/home-feed/home-feed.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { ObservabilityModule } from './observability/observability.module.js';

@Module({
  imports: [
    ConfigModule,
    // Built from the validated config, not process.env: the log level and the
    // pretty-print decision then cannot disagree with what the schema accepted.
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [AppConfig],
      // The type requires `providers` even though the factory needs none.
      providers: [],
      useFactory: (config: AppConfig) =>
        buildLoggerConfig({
          level: config.LOG_LEVEL,
          environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
          release: config.SENTRY_RELEASE,
          // Pretty printing is for a human watching a terminal. It emits
          // multi-line, coloured text, which a log collector cannot parse.
          pretty: config.NODE_ENV === 'development',
        }),
    }),
    DbModule,
    // T7.06/T7.07. Notification enqueue + dispatch, global like
    // DbModule: nearly every feature module writes rows in its
    // own transaction; the jobs module drives the dispatcher.
    NotificationsModule,
    CacheModule,
    CryptoModule,
    SmsModule,
    // T2.14. Imported directly, not only through the auth modules below,
    // because the global `JwtAuthGuard` provider in this module resolves
    // `TokenService`/`SessionService` from this module's imports. Nest
    // deduplicates the module, so there is still one instance of each.
    SessionModule,
    // T2.12. Customer/rider OTP auth. It imports `OtpModule` (T2.10) and
    // `SessionModule` (T2.11), so their providers stay in the real graph —
    // which is what catches an `import type` DI failure at boot.
    MobileAuthModule,
    // T2.13. Admin/store-owner/store-staff password + TOTP auth with cookie
    // sessions. Imports the same Otp/Session modules; Nest deduplicates them.
    ConsoleAuthModule,
    // T8.02. Customer web OTP auth with cookie sessions (G15). Imports the
    // mobile auth module for the shared OTP service; Nest deduplicates it.
    WebAuthModule,
    // T2.14. Object-level authorization for the feature modules to come;
    // imported here so its provider is in the real graph from the start.
    OwnershipModule,
    // T2.15. Profile, account deletion, the customer address book and
    // admin suspend/reactivate.
    UsersModule,
    AddressesModule,
    AdminModule,
    // T2.16. Push-token registration for any signed-in role.
    DevicesModule,
    // T7.07. Notification inbox for any signed-in role.
    NotificationsInboxModule,
    // T2.17. Maintenance jobs: in-process timers by default
    // (JOB_RUNNER=timer; BullMQ is opt-in for a dedicated Redis);
    // processors only when RUN_JOBS=true. No HTTP surface.
    JobsModule,
    // T3.02. Object-storage upload grants (local disk in development,
    // S3-compatible stub for production) and the public file route.
    UploadsModule,
    // System default-image library (owner picks by item name, or uploads own photo).
    DefaultImagesModule,
    // T3.03. Store lifecycle + staff provisioning.
    StoresModule,
    // T3.05. Categories: admin CRUD + the public tree.
    CategoriesModule,
    // T7.03. Banners: admin CRUD + the public carousel.
    BannersModule,
    // T7.05. Audit browsing: admin trail + owner/manager store trail, read-only.
    AuditModule,
    // T3.06. Products: store catalog CRUD + the public shelf.
    ProductsModule,
    InventoryModule,
    // T3.09. Stock batches + near-expiry list; the expiry job is in JobsModule.
    BatchesModule,
    // T4.03. Customer favorites with live price/stock.
    FavoritesModule,
    // T4.04. Customer cart, one active cart per store.
    CartModule,
    // T4.05. Advisory checkout quote + shared offer discount computation.
    CheckoutModule,
    // T4.06. Offers CRUD + approval (also imported by CheckoutModule
    // for the discount service; Nest deduplicates the module).
    OffersModule,
    // T4.07. Order placement: one transaction, idempotent replay.
    OrdersModule,
    // T5.02/T5.03. Payments: initiation (wallet pays now, provider
    // stubs refuse 501) and the signature-gated provider webhook.
    PaymentsModule,
    // T5.06. Returns: customer claims, store review, completion
    // into the refund queue or a replacement order.
    ReturnsModule,
    // T5.08. Reviews: one per delivered order, public store list,
    // rating aggregates maintained by the 0011 trigger.
    ReviewsModule,
    // T6.01. Rider onboarding: encrypted KYC identity numbers,
    // private document attach, the KYC gate for T6.02/T6.03.
    RidersModule,
    HomeFeedModule,
    // T7.08. Reports: admin overview + riders, store sales,
    // read-only Kathmandu-day aggregates.
    ReportsModule,
    // T7.09. Support basics: public support phone + customer
    // order-issue reports (audit record + admin notifications).
    SupportModule,
    HealthModule,
    PublicConfigModule,
    // T11.07. Error reporting (Sentry envelope, DSN-gated), alert
    // routing (webhook/log), job health, admin ops summary. Global:
    // the exception filter and jobs consume the reporter.
    ObservabilityModule,
  ],
  providers: [
    // The global guard chain, in execution order (T2.14). Nest runs
    // `APP_GUARD` providers in the order they are declared here, then
    // controller/route guards (where `CsrfGuard` lives), then pipes — so
    // authentication and authorization answer 401/403 before any body
    // validation runs.
    //
    // 1. Authentication, deny by default: every route needs a session
    //    unless `@Public()` (or `@OptionalAuth()` with a purpose token).
    //    Attaches the caller — including `authMethod` — that every later
    //    guard reads.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 2. Authorization against the same `@ApiRoles` metadata the OpenAPI
    //    document publishes as `x-roles`. A route with no declaration is
    //    403 here even for an authenticated caller: omissions fail closed.
    { provide: APP_GUARD, useClass: RolesGuard },
    // 3. Per-route rate limits. After authentication so `user`-keyed
    //    limits can key on the verified caller, and so an unauthenticated
    //    or wrong-role request is refused before it can spend anyone's
    //    allowance; `phone`/`ip`-keyed public limits are unaffected (the
    //    coarse global limit is Express middleware in `main.ts`, ahead of
    //    all of this, because a guard never runs for an unmatched path).
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
