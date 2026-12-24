'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import {
  authFieldTarget,
  authFlowReducer,
  fieldErrorKey,
  initialAuthFlow,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  type AuthMode,
} from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { localePath } from '../lib/i18n';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Email-code auth form, shared by the separate login and register pages.
 * `mode` is fixed by the page that renders it (`login` on
 * `/[locale]/login`, `signup` on `/[locale]/register`) — there is no mode
 * toggle and no email/mobile toggle. The code always goes to the email
 * address (`channel: 'email'`):
 *
 * - Login: email field only → send code → enter code → signed in, with a
 *   create-account link to the register page below.
 * - Register: email (mandatory, receives the code) + mobile number
 *   (mandatory, format-validated and stored unverified) → send code →
 *   enter code → account created, with a login link below. Clean fields
 *   only — no verification-status notices.
 *
 * Email (and, on register, the mobile number) is validated client-side
 * before any API call; invalid input is a field error and nothing is
 * sent. Codes are requested from `POST /auth/otp/request` and verified at
 * `POST /auth/web/otp/verify`, which sets the cookie session; on success
 * the session provider records the user and the router replaces to the
 * sanitised `next` target. The code itself is never logged or persisted.
 */
export function AuthForm({ mode, next }: { mode: AuthMode; next: string }) {
  const { locale, t } = useI18n();
  const { status, signIn } = useSession();
  const router = useRouter();
  const [flow, dispatch] = useReducer(authFlowReducer, initialAuthFlow);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  /** The normalised email the current code was sent to. */
  const [sentEmail, setSentEmail] = useState('');
  /** Register only: the normalised mobile stored (unverified) at signup. */
  const [sentPhone, setSentPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const codeInput = useRef<HTMLInputElement>(null);

  // Already signed in (e.g. followed a stale login link): go to next.
  useEffect(() => {
    if (status === 'authenticated') router.replace(next);
  }, [status, next, router]);

  // Resend countdown.
  useEffect(() => {
    if (flow.step !== 'code' || flow.resendInSeconds <= 0) return;
    const id = window.setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => window.clearInterval(id);
  }, [flow.step, flow.resendInSeconds]);

  useEffect(() => {
    if (flow.step === 'code') codeInput.current?.focus();
  }, [flow.step]);

  function clearMessages(): void {
    setError(null);
    setFieldErrors({});
  }

  function showError(caught: unknown): void {
    const rendered = renderApiError(caught, locale);
    setError(rendered);
    const fields: Record<string, string> = {};
    for (const field of rendered.fields) {
      const target = authFieldTarget(field.field);
      const key = fieldErrorKey(field.field, field.rule);
      if (target !== null && key !== null) fields[target] = t(key);
    }
    setFieldErrors(fields);
  }

  function localFieldErrors(errors: Record<string, string>): void {
    setError(null);
    setFieldErrors(errors);
  }

  async function requestCode(): Promise<void> {
    // Validate before any API call: email on both pages, plus the
    // mandatory mobile number on register.
    const normalizedEmail = normalizeEmailInput(email);
    const normalizedPhone = mode === 'signup' ? normalizePhoneInput(phone) : null;
    const errors: Record<string, string> = {};
    if (normalizedEmail === null) errors.email = t('validation.invalidEmail');
    if (mode === 'signup' && normalizedPhone === null) {
      errors.phone = t('validation.invalidPhone');
    }
    if (normalizedEmail === null || Object.keys(errors).length > 0) {
      localFieldErrors(errors);
      return;
    }
    dispatch({ type: 'requestStarted' });
    clearMessages();
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { email: normalizedEmail, channel: 'email', purpose: mode, language: locale },
      });
      setSentEmail(normalizedEmail);
      setSentPhone(normalizedPhone ?? '');
      setCode('');
      dispatch({ type: 'codeSent', resendAfterSeconds: result.resendAfterSeconds });
    } catch (caught) {
      dispatch({ type: 'requestFailed' });
      showError(caught);
    }
  }

  async function verifyCode(): Promise<void> {
    const normalizedCode = normalizeCodeInput(code);
    if (normalizedCode === null) {
      localFieldErrors({ code: t('validation.invalidOtp') });
      return;
    }
    dispatch({ type: 'verifyStarted' });
    clearMessages();
    try {
      const session = await getApiClient().operations.verifyWebOtp({
        body:
          mode === 'signup'
            ? {
                email: sentEmail,
                phone: sentPhone,
                channel: 'email' as const,
                purpose: 'signup' as const,
                code: normalizedCode,
                preferredLanguage: locale,
              }
            : {
                email: sentEmail,
                channel: 'email' as const,
                purpose: 'login' as const,
                code: normalizedCode,
              },
      });
      signIn(session.user, session.expiresIn);
      router.replace(next);
    } catch (caught) {
      dispatch({ type: 'verifyFailed' });
      showError(caught);
    }
  }

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    if (flow.busy) return;
    void (flow.step === 'details' ? requestCode() : verifyCode());
  }

  const inputClass =
    'h-12 w-full rounded-lg border border-line bg-surface px-4 text-base placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
  const labelClass = 'block text-xs font-semibold uppercase tracking-[0.08em] text-ink-muted';
  const errorClass = 'mt-1 text-sm text-danger-700';
  const primaryClass =
    'h-[52px] w-full rounded-lg bg-brand-deep px-5 text-base font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

  // The other auth page, carrying the sanitised return target so a
  // checkout → login → register detour still lands back at checkout.
  const switchHref = `${localePath(locale, mode === 'login' ? '/register' : '/login')}?next=${encodeURIComponent(next)}`;

  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 space-y-5">
      {error !== null && (
        <div role="alert" className="rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700">
          <p>{error.message}</p>
          {error.requestId !== null && (
            <p className="mt-1 text-xs">
              {t('web.error.reference', { requestId: error.requestId })}
            </p>
          )}
        </div>
      )}

      {flow.step === 'details' ? (
        <>
          <div>
            <label htmlFor="auth-email" className={labelClass}>
              {t('auth.email')}
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('auth.emailPlaceholder')}
              aria-invalid={fieldErrors.email !== undefined}
              className={`${inputClass} mt-2`}
            />
            {fieldErrors.email !== undefined && <p className={errorClass}>{fieldErrors.email}</p>}
          </div>

          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-phone" className={labelClass}>
                {t('auth.phone')}
              </label>
              <div className="mt-2 flex overflow-hidden rounded-lg border border-line bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700">
                <span
                  aria-hidden="true"
                  className="flex h-12 shrink-0 items-center border-r border-line px-4 text-base font-medium text-ink"
                >
                  {'+977'}
                </span>
                <input
                  id="auth-phone"
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder={t('auth.phonePlaceholder')}
                  aria-invalid={fieldErrors.phone !== undefined}
                  className="h-12 min-w-0 flex-1 px-4 text-base placeholder:text-ink-muted focus:outline-none"
                />
              </div>
              {fieldErrors.phone !== undefined && <p className={errorClass}>{fieldErrors.phone}</p>}
            </div>
          )}

          <button type="submit" disabled={flow.busy} className={primaryClass}>
            {flow.busy ? t('web.auth.sending') : `${t('auth.sendOtp')} →`}
          </button>

          <p className="text-center text-sm">
            <Link
              href={switchHref}
              className="inline-flex min-h-11 items-center px-2 py-2 font-bold text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {mode === 'login' ? t('auth.createAccount') : t('auth.login')}
            </Link>
          </p>
        </>
      ) : (
        <>
          <div>
            <h2 className="text-lg font-bold text-ink">{t('web.auth.codeTitle')}</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {t('web.auth.codeSentToEmail', { email: sentEmail })}
            </p>
          </div>

          <div>
            <label htmlFor="auth-code" className={labelClass}>
              {t('auth.otp')}
            </label>
            <input
              ref={codeInput}
              id="auth-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              aria-invalid={fieldErrors.code !== undefined}
              className={`${inputClass} mt-1 tracking-widest`}
            />
            {fieldErrors.code !== undefined && <p className={errorClass}>{fieldErrors.code}</p>}
          </div>

          <button type="submit" disabled={flow.busy} className={primaryClass}>
            {flow.busy ? t('web.auth.verifying') : t('auth.verify')}
          </button>

          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              disabled={flow.busy || flow.resendInSeconds > 0}
              onClick={() => void requestCode()}
              className="inline-flex min-h-11 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {flow.resendInSeconds > 0
                ? t('auth.resendIn', {
                    seconds: localizeDigits(String(flow.resendInSeconds), locale === 'ne'),
                  })
                : t('auth.resend')}
            </button>
            <button
              type="button"
              disabled={flow.busy}
              onClick={() => {
                clearMessages();
                dispatch({ type: 'changeDetails' });
              }}
              className="inline-flex min-h-11 items-center py-2 font-medium text-ink-muted underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.auth.changeIdentifier')}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
