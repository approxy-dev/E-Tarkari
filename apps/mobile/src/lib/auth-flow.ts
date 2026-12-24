import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { toAsciiDigits, type Language } from '@etarkari/shared/i18n';
import type { RenderedApiError } from './errors';

/**
 * OTP auth flow logic: the pure decisions behind the separate login
 * and register screens, mirroring the API's validation so the app
 * never sends a request the API is guaranteed to refuse — and never
 * burns a single-use code on a shape error the API checks before
 * consuming it.
 *
 * Login is email only: email + Send code, then the 6-digit code
 * sent to that email. Register collects email and mobile number,
 * both mandatory and format-validated before anything is sent; the
 * code still goes to the email, and the mobile number is stored
 * unverified at signup (no code is sent to it). There are no mode
 * or channel toggles — each screen's purpose is fixed by its route,
 * and the signup role is fixed by the binary (app-identity.ts).
 * Emails trim and lowercase; phone spellings (`98…`, `098…`,
 * `+977 98…`, Devanagari digits) normalize to E.164. The normalized
 * values and ASCII code are what travel; the user's typed spelling
 * stays on screen. Neither is ever logged.
 */

/** Normalises a typed email or returns null. */
export function normalizeEmailInput(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Normalizes a typed phone (Devanagari digits accepted) or null. */
export function normalizePhoneInput(raw: string): string | null {
  return normalizeNepaliPhone(toAsciiDigits(raw));
}

/**
 * Sanitises code input as typed: Devanagari digits become ASCII,
 * anything else non-numeric is dropped, capped at the 6 digits the
 * API issues. Pasting "१२३४५६" or "123 456" both land as `123456`.
 */
export function sanitizeCodeInput(raw: string): string {
  return toAsciiDigits(raw).replace(/\D/g, '').slice(0, 6);
}

/** A complete six-digit OTP code as typed, or null. */
export function normalizeCodeInput(raw: string): string | null {
  const code = sanitizeCodeInput(raw);
  return code.length === 6 ? code : null;
}

/**
 * Truthful `deviceInfo` for the session row (verify body, ≤255
 * chars, trimmed server-side): platform, app version and UI
 * language from the running app — nothing invented, no device
 * identifiers.
 */
export function deviceInfoString(input: {
  platform: string;
  appVersion: string;
  locale: string;
  appName?: string;
}): string {
  return `${input.platform} · ${input.appName ?? 'E-Tarkari'} ${input.appVersion} · ${input.locale}`.slice(
    0,
    255,
  );
}

/** The fixed purpose of a screen: login screen or register screen. */
export type AuthMode = 'login' | 'signup';
export type AuthRole = 'customer' | 'rider';

/**
 * `POST /auth/otp/request` body: the code always goes to the email,
 * for both login and signup. The register screen's mobile number is
 * validated before this is sent but does not ride on the request —
 * it is stored at verify time.
 */
export interface OtpRequestBody {
  email: string;
  channel: 'email';
  purpose: AuthMode;
  language: Language;
}

export function buildOtpRequestBody(input: {
  email: string;
  purpose: AuthMode;
  language: Language;
}): OtpRequestBody {
  return {
    email: input.email,
    channel: 'email',
    purpose: input.purpose,
    language: input.language,
  };
}

/**
 * `POST /auth/otp/verify` body. Login carries email + code only.
 * Signup additionally carries the mandatory mobile number (stored
 * format-validated, unverified), the binary's fixed role and the
 * preferred language — the API rejects those on login.
 */
export interface OtpVerifyBody {
  email: string;
  phone?: string;
  channel: 'email';
  purpose: AuthMode;
  code: string;
  role?: AuthRole;
  preferredLanguage?: Language;
  deviceInfo?: string;
}

export type OtpVerifyInput =
  | { purpose: 'login'; email: string; code: string; deviceInfo: string }
  | {
      purpose: 'signup';
      email: string;
      phone: string;
      code: string;
      role: AuthRole;
      preferredLanguage: Language;
      deviceInfo: string;
    };

export function buildOtpVerifyBody(input: OtpVerifyInput): OtpVerifyBody {
  if (input.purpose === 'signup') {
    return {
      email: input.email,
      phone: input.phone,
      channel: 'email',
      purpose: 'signup',
      code: input.code,
      role: input.role,
      preferredLanguage: input.preferredLanguage,
      deviceInfo: input.deviceInfo,
    };
  }
  return {
    email: input.email,
    channel: 'email',
    purpose: 'login',
    code: input.code,
    deviceInfo: input.deviceInfo,
  };
}

export interface LoginFlowState {
  step: 'details' | 'code';
  /** Seconds until resend is allowed; 0 means resend now. */
  resendInSeconds: number;
  busy: boolean;
}

export const initialLoginFlow: LoginFlowState = {
  step: 'details',
  resendInSeconds: 0,
  busy: false,
};

export type LoginFlowEvent =
  | { type: 'requestStarted' }
  | { type: 'codeSent'; resendAfterSeconds: number }
  | { type: 'requestFailed'; retryAfterSeconds?: number | null }
  | { type: 'verifyStarted' }
  | { type: 'verifyFailed'; retryAfterSeconds?: number | null }
  | { type: 'changeDetails' }
  | { type: 'tick' };

/**
 * One auth screen's state machine. The purpose is fixed by which
 * screen this is (login vs register are separate routes), because
 * the OTP purposes are distinct server-side and the request
 * endpoint must not reveal whether an account exists: a signup code
 * for an existing email (or a login code for an unknown one) is
 * simply never sent, and the identical response body is all the
 * app sees.
 */
export function loginFlowReducer(state: LoginFlowState, event: LoginFlowEvent): LoginFlowState {
  switch (event.type) {
    case 'requestStarted':
    case 'verifyStarted':
      return { ...state, busy: true };
    case 'codeSent':
      return {
        ...state,
        step: 'code',
        busy: false,
        resendInSeconds: Math.max(0, Math.trunc(event.resendAfterSeconds)),
      };
    case 'requestFailed':
    case 'verifyFailed':
      return {
        ...state,
        busy: false,
        resendInSeconds:
          event.retryAfterSeconds != null
            ? Math.max(state.resendInSeconds, Math.trunc(event.retryAfterSeconds))
            : state.resendInSeconds,
      };
    case 'changeDetails':
      return { ...state, step: 'details', busy: false, resendInSeconds: 0 };
    case 'tick':
      return state.resendInSeconds > 0
        ? { ...state, resendInSeconds: state.resendInSeconds - 1 }
        : state;
  }
}

export interface AuthErrorAction {
  /** Clear the typed code (it was wrong, expired or spent). */
  clearCode: boolean;
  /** Return to the details step (the code step cannot succeed). */
  goToDetailsStep: boolean;
}

/**
 * What the screen does with a rendered API error, beyond showing its
 * message. The API deliberately answers every code failure with the
 * same `OTP_INVALID` (wrong, expired, exhausted, never sent), so the
 * app cannot — and must not pretend to — distinguish them.
 * Suspension is named by the API only after a correct code, and no
 * retry on the code step can change it, so back to the details
 * step.
 */
export function authErrorAction(error: RenderedApiError): AuthErrorAction {
  switch (error.code) {
    case 'OTP_INVALID':
    case 'OTP_LOCKED':
    case 'RATE_LIMITED':
      return { clearCode: true, goToDetailsStep: false };
    case 'ACCOUNT_SUSPENDED':
      return { clearCode: true, goToDetailsStep: true };
    default:
      return { clearCode: false, goToDetailsStep: false };
  }
}

/**
 * Signup raced an existing account: the API logs the caller into
 * that account with its existing role instead of creating the
 * requested one. The app must say so rather than silently landing a
 * would-be rider in the customer home.
 */
export function signupRoleMismatch(chosenRole: AuthRole, accountRole: string): boolean {
  return accountRole !== chosenRole;
}

export interface SignOutSequenceDeps {
  /** Unregister this device while still authenticated. Must not throw. */
  unregisterDevice: () => Promise<void>;
  /** Revoke the session server-side (best-effort). */
  logout: () => Promise<void>;
  /** End the local session. Always runs. */
  endLocalSession: () => Promise<void>;
}

/**
 * Logout ordering: unregister the device first, while the access
 * token is still valid — after revocation the DELETE would 401 and
 * the row would keep receiving another user's notifications on a
 * shared phone. A failed unregister must never block logout: the
 * logout call also carries the push token (the API unregisters it
 * there, owner-only), and the local session ends regardless.
 */
export async function performSignOut(deps: SignOutSequenceDeps): Promise<void> {
  try {
    await deps.unregisterDevice();
  } catch {
    // Recorded by the coordinator; logout proceeds (see header).
  }
  try {
    await deps.logout();
  } catch {
    // Best-effort: the local session ends regardless of the wire.
  }
  await deps.endLocalSession();
}
