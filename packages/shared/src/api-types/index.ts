/**
 * API contracts that both the server and the clients share.
 *
 * Endpoint types are GENERATED from OpenAPI into `generated.ts` in this
 * folder (T2.19; regenerate, never hand-edit), and `./client` is the typed
 * fetch wrapper over them. This file additionally holds the hand-written
 * envelopes and primitives that generation cannot express well.
 */
export * from './generated';
export * from './client';
import type { Language } from '../i18n/language';
import type { OrderStatus, PaymentMethod, PaymentStatus, UserRole } from '../enums';
import type { PublicOtpPurpose } from '../constants';

/**
 * Every list endpoint uses this keyset envelope (roadmap §3 rule 14,
 * established in T3.04): request `?cursor=&limit=` (limit default 20,
 * clamped to 1–100), receive `items` plus an opaque `nextCursor` that
 * is `null` exactly when the walk is finished. No page numbers, no
 * totals — offset pages skip/duplicate rows on append-heavy tables.
 */
export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

export interface SortParam {
  field: string;
  direction: 'asc' | 'desc';
}

/** Access + refresh token pair returned by the auth endpoints. */
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until `accessToken` expires. */
  expiresIn: number;
  tokenType: 'Bearer';
}

export interface AuthUser {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string;
  email: string | null;
  preferredLanguage: Language;
  status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
}

export interface LoginResult {
  user: AuthUser;
  tokens: AuthTokens;
}

/**
 * Request/verify OTP. The response shape is identical for known and unknown
 * phones.
 *
 * ## The purpose names are the database's
 *
 * `reset_password`, not `password_reset`: the `otp_codes.purpose` CHECK uses
 * those strings, and a client that sent the other spelling would fail
 * validation even though it means the same thing. The first version of these
 * two interfaces used the English word order, which the database would have
 * rejected — caught when the OTP service was wired up.
 *
 * `change_phone` is deliberately absent from the request body: it is issued to
 * an authenticated user from the profile flow, not requested anonymously.
 */
export interface RequestOtpBody {
  phone: string;
  purpose: PublicOtpPurpose;
  /** Which language the SMS should be written in. Defaults to the app's. */
  language?: Language;
}

/**
 * What a successful request returns.
 *
 * Deliberately identical for every branch — a code was sent, the account exists
 * (signup), the account does not exist (login), the account is suspended, the
 * provider failed, or a resend is on cooldown. Any difference between them is
 * an account-enumeration oracle, which is why there is no `sent` flag.
 */
export interface RequestOtpResponse {
  ok: true;
  /** Honest: when the same request would actually send again. */
  resendAfterSeconds: number;
}

export interface VerifyOtpBody {
  phone: string;
  purpose: PublicOtpPurpose;
  code: string;
  deviceId?: string;
  deviceToken?: string;
}

/** Money is always a decimal string in responses. Never a float. */
export type MoneyString = string;
/** Quantities are decimal strings with 3 decimals. */
export type QuantityString = string;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface OrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  total: MoneyString;
  storeName: string;
  placedAt: string;
}

/** Health of the API process and its dependencies. */
export interface HealthReport {
  status: 'ok' | 'degraded' | 'down';
  uptimeSeconds: number;
  checks: Array<{
    name: 'database' | 'redis' | 'storage';
    status: 'up' | 'down';
    latencyMs?: number;
  }>;
}

/**
 * Startup configuration a mobile app fetches before it can do anything else.
 *
 * Public, because an app must learn the force-update gate and the maintenance
 * state before it has a token. Versions are dotted strings, compared by the
 * client: the API does not decide whether an app is too old, it only states the
 * minimum.
 */
export interface AppConfigResponse {
  minAppVersion: {
    android: string;
    ios: string;
  };
  /**
   * The `maintenance_mode` platform setting. Kept under its original
   * name for clients already reading it; `maintenanceMode` below is
   * the same value under the setting's own name (T7.02). When true
   * the apps show a maintenance screen and the API refuses new order
   * placement with 503 `MAINTENANCE_MODE`; in-flight work drains.
   */
  maintenance: boolean;
  /** Same value as `maintenance` (T7.02 alias). */
  maintenanceMode: boolean;
  /**
   * The published support number (`support_phone`), E.164, or `''`
   * when none is configured — clients hide the call action then.
   */
  supportPhone: string;
  /** Language for new users / first launch (`default_language`). */
  defaultLanguage: 'en' | 'ne';
  /**
   * Whether cash on delivery is offered (`cod_enabled`). Checkout
   * hides COD when false; placement refuses it regardless.
   */
  codEnabled: boolean;
  /**
   * Whether the eSewa provider is enabled with merchant
   * credentials (T11.05). Clients offer eSewa checkout only
   * when true; placement/initiation refuse it regardless.
   */
  esewaEnabled: boolean;
  /** Whether the Khalti provider is enabled (T11.05), as `esewaEnabled`. */
  khaltiEnabled: boolean;
  /**
   * Whether email OTP verification is enabled. Channel availability
   * is public configuration: clients show the email identifier only
   * when true, and the API refuses the channel otherwise.
   */
  emailVerificationEnabled: boolean;
  /**
   * Whether WhatsApp OTP verification is configured (all Meta
   * variables present). Clients offer the phone identifier only
   * when true; until then phone verification reports not available.
   */
  whatsappVerificationEnabled: boolean;
  /** Whether SMS OTP verification is enabled (not UI-selected). */
  smsVerificationEnabled: boolean;
}
