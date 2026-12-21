import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { toAsciiDigits } from '@etarkari/shared/i18n';
import type { RenderedApiError } from './errors';

/**
 * OTP auth flow logic (T10.02): the pure decisions behind the login
 * screen, mirroring the API's validation so the app never sends a
 * request the API is guaranteed to refuse — and never burns a
 * single-use code on a shape error the API checks before consuming
 * it (mobile-auth.service.ts ordering rule).
 *
 * Phone/code spelling: the API normalizes domestic spellings
 * (`98…`, `098…`, `+977 98…`) but speaks ASCII digits only, so
 * Devanagari digits (०१२…) are converted here, exactly as the web
 * store does (apps/web/src/lib/auth.ts). The normalized E.164 phone
 * and ASCII code are what travel; the user's typed spelling stays
 * on screen. Neither is ever logged.
 */

/** Normalizes a typed phone (Devanagari digits accepted) or null. */
export type VerificationChannel = 'email' | 'sms';

/** Normalises a typed email or returns null. */
export function normalizeEmailInput(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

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

export type FullNameProblem = 'required' | 'tooShort' | 'tooLong';

/**
 * Signup name rule, mirroring the API (trimmed length 2–100, checked
 * before the OTP is consumed). Returns null when acceptable.
 */
export function fullNameProblem(raw: string): FullNameProblem | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return 'required';
  if (trimmed.length < 2) return 'tooShort';
  if (trimmed.length > 100) return 'tooLong';
  return null;
}

/**
 * Truthful `deviceInfo` for the session row (verify body, ≤255
 * chars, trimmed server-side): platform, app version and UI
 * language from the running app — nothing invented, no device
 * identifiers. `PUT /me/devices` itself accepts only
 * `{ pushToken, platform }` (strict schema), so version/locale
 * cannot ride there; this is where they belong.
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

export type AuthMode = 'login' | 'signup';
export type AuthRole = 'customer' | 'rider';

export interface LoginFlowState {
  mode: AuthMode;
  step: 'phone' | 'code';
  /** Seconds until resend is allowed; 0 means resend now. */
  resendInSeconds: number;
  busy: boolean;
  /** Failed verify attempts against the current code. */
  failedAttempts: number;
}

export const initialLoginFlow: LoginFlowState = {
  mode: 'login',
  step: 'phone',
  resendInSeconds: 0,
  busy: false,
  failedAttempts: 0,
};

export type LoginFlowEvent =
  | { type: 'setMode'; mode: AuthMode }
  | { type: 'requestStarted' }
  | { type: 'codeSent'; resendAfterSeconds: number }
  | { type: 'requestFailed'; retryAfterSeconds?: number | null }
  | { type: 'verifyStarted' }
  | { type: 'verifyFailed'; code: string; retryAfterSeconds?: number | null }
  | { type: 'changePhone' }
  | { type: 'tick' };

/**
 * The login screen's state machine. Mode is explicit because the OTP
 * purposes are distinct server-side and the request endpoint must
 * not reveal whether an account exists: a signup code for an
 * existing phone (or a login code for an unknown one) is simply
 * never sent, and the identical response body is all the app sees.
 * Role choice exists only in signup mode; login's role comes from
 * the account.
 */
export function loginFlowReducer(state: LoginFlowState, event: LoginFlowEvent): LoginFlowState {
  switch (event.type) {
    case 'setMode':
      // A code issued for one purpose cannot verify for the other.
      return { ...initialLoginFlow, mode: event.mode };
    case 'requestStarted':
    case 'verifyStarted':
      return { ...state, busy: true };
    case 'codeSent':
      return {
        ...state,
        step: 'code',
        busy: false,
        failedAttempts: 0,
        resendInSeconds: Math.max(0, Math.trunc(event.resendAfterSeconds)),
      };
    case 'requestFailed':
      return {
        ...state,
        busy: false,
        resendInSeconds:
          event.retryAfterSeconds != null
            ? Math.max(state.resendInSeconds, Math.trunc(event.retryAfterSeconds))
            : state.resendInSeconds,
      };
    case 'verifyFailed':
      return {
        ...state,
        busy: false,
        failedAttempts:
          event.code === 'OTP_INVALID' ? state.failedAttempts + 1 : state.failedAttempts,
        resendInSeconds:
          event.retryAfterSeconds != null
            ? Math.max(state.resendInSeconds, Math.trunc(event.retryAfterSeconds))
            : state.resendInSeconds,
      };
    case 'changePhone':
      return { ...state, step: 'phone', busy: false, resendInSeconds: 0, failedAttempts: 0 };
    case 'tick':
      return state.resendInSeconds > 0
        ? { ...state, resendInSeconds: state.resendInSeconds - 1 }
        : state;
  }
}

export interface AuthErrorAction {
  /** Clear the typed code (it was wrong, expired or spent). */
  clearCode: boolean;
  /** Return to the phone step (the code step cannot succeed). */
  goToPhoneStep: boolean;
  /** Show the "check the SMS / request a fresh code" hint. */
  showCodeHint: boolean;
}

/**
 * What the screen does with a rendered API error, beyond showing its
 * message. The API deliberately answers every code failure with the
 * same `OTP_INVALID` (wrong, expired, exhausted, never sent), so the
 * app cannot — and must not pretend to — distinguish them; after a
 * couple of failures the honest help is the hint, not a diagnosis.
 * Suspension is named by the API only after a correct code, and no
 * retry on the code step can change it, so back to the phone step.
 */
export function authErrorAction(error: RenderedApiError, failedAttempts: number): AuthErrorAction {
  switch (error.code) {
    case 'OTP_INVALID':
      return { clearCode: true, goToPhoneStep: false, showCodeHint: failedAttempts + 1 >= 2 };
    case 'OTP_LOCKED':
    case 'RATE_LIMITED':
      return { clearCode: true, goToPhoneStep: false, showCodeHint: true };
    case 'ACCOUNT_SUSPENDED':
      return { clearCode: true, goToPhoneStep: true, showCodeHint: false };
    default:
      return { clearCode: false, goToPhoneStep: false, showCodeHint: false };
  }
}

/**
 * Signup raced an existing account: the API logs the caller into
 * that account with its existing role instead of creating the
 * requested one (PHONE_TAKEN is never surfaced after a correct
 * code). The app must say so rather than silently landing a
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
 * Logout ordering (T10.02): unregister the device first, while the
 * access token is still valid — after revocation the DELETE would
 * 401 and the row would keep receiving another user's notifications
 * on a shared phone. A failed unregister must never block logout:
 * the logout call also carries the push token (the API unregisters
 * it there, owner-only), and the local session ends regardless.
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
