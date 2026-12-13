/**
 * Hand-written API contracts that both the server and the clients share.
 * From Phase 2 onwards, endpoint types are GENERATED from OpenAPI into
 * `generated.ts` in this folder; this file holds the envelopes and the
 * primitives that generation cannot express well.
 */
import type { Language } from '../i18n/language';
import type { OrderStatus, PaymentMethod, PaymentStatus, UserRole } from '../enums';

/** Every list endpoint uses this envelope. */
export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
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

/** Request/verify OTP. The response shape is identical for known and unknown phones. */
export interface RequestOtpBody {
  phone: string;
  purpose: 'login' | 'password_reset' | 'phone_change';
}

export interface VerifyOtpBody {
  phone: string;
  code: string;
  purpose: 'login' | 'password_reset' | 'phone_change';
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
  maintenance: boolean;
}
