'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import { useRouter } from 'next/navigation';
import { useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import {
  fieldErrorKey,
  initialLoginFlow,
  loginFlowReducer,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  type LoginMode,
  type VerificationChannel,
} from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Phone + OTP login/signup form (T8.02).
 *
 * Mode is explicit (login vs signup) because the OTP purposes are
 * distinct and the request endpoint must not reveal whether an account
 * exists — the API answers identically in every branch, so the page
 * cannot (and must not) guess. Codes are requested from the shared
 * `POST /auth/otp/request` and verified at `POST /auth/web/otp/verify`,
 * which sets the cookie session; on success the session provider records
 * the user and the router replaces to the sanitised `next` target.
 *
 * Errors render through `renderApiError` (`errors.*` in the active
 * locale), with validation field errors attached to their inputs where
 * the dictionary has a specific line. The code itself is never logged
 * or persisted.
 */
export function LoginForm({ next }: { next: string }) {
  const { locale, t } = useI18n();
  const { status, signIn } = useSession();
  const router = useRouter();
  const [flow, dispatch] = useReducer(loginFlowReducer, initialLoginFlow);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<VerificationChannel>('email');
  const [fullName, setFullName] = useState('');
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

  function showError(caught: unknown): void {
    const rendered = renderApiError(caught, locale);
    setError(rendered);
    const fields: Record<string, string> = {};
    for (const field of rendered.fields) {
      const key = fieldErrorKey(field.field, field.rule);
      if (key !== null) fields[field.field] = t(key);
    }
    setFieldErrors(fields);
  }

  function localFieldError(field: string, key: string): void {
    setError(null);
    setFieldErrors({ [field]: t(key) });
  }

  async function requestCode(): Promise<void> {
    if (channel === 'sms') {
      // Mobile verification is not working yet (Sparrow pending);
      // the API refuses this channel too. Email is the working path.
      localFieldError('channel', 'auth.mobileVerificationUnavailable');
      return;
    }
    const normalizedEmail = normalizeEmailInput(email);
    if (normalizedEmail === null) {
      localFieldError('email', 'validation.invalidEmail');
      return;
    }
    const normalizedPhone = normalizePhoneInput(phone);
    if (flow.mode === 'signup' && normalizedPhone === null) {
      localFieldError('phone', 'validation.invalidPhone');
      return;
    }
    if (flow.mode === 'signup' && fullName.trim().length < 2) {
      localFieldError('fullName', 'validation.tooShort');
      return;
    }
    dispatch({ type: 'requestStarted' });
    setError(null);
    setFieldErrors({});
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { email: normalizedEmail, channel: 'email', purpose: flow.mode, language: locale },
      });
      setCode('');
      dispatch({ type: 'codeSent', resendAfterSeconds: result.resendAfterSeconds });
    } catch (caught) {
      dispatch({ type: 'requestFailed' });
      showError(caught);
    }
  }

  async function verifyCode(): Promise<void> {
    const normalizedEmail = normalizeEmailInput(email);
    const normalizedPhone = normalizePhoneInput(phone);
    const normalizedCode = normalizeCodeInput(code);
    if (normalizedEmail === null) {
      dispatch({ type: 'changePhone' });
      localFieldError('email', 'validation.invalidEmail');
      return;
    }
    if (flow.mode === 'signup' && normalizedPhone === null) {
      dispatch({ type: 'changePhone' });
      localFieldError('phone', 'validation.invalidPhone');
      return;
    }
    if (normalizedCode === null) {
      localFieldError('code', 'validation.invalidOtp');
      return;
    }
    dispatch({ type: 'verifyStarted' });
    setError(null);
    setFieldErrors({});
    try {
      const session = await getApiClient().operations.verifyWebOtp({
        body:
          flow.mode === 'signup'
            ? {
                phone: normalizedPhone as string,
                email: normalizedEmail,
                channel: 'email' as const,
                purpose: 'signup' as const,
                code: normalizedCode,
                fullName: fullName.trim(),
                preferredLanguage: locale,
              }
            : {
                email: normalizedEmail,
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
    void (flow.step === 'phone' ? requestCode() : verifyCode());
  }

  const inputClass =
    'min-h-12 w-full rounded-xl border border-line bg-surface px-4 py-3 text-base placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
  const labelClass = 'block text-sm font-bold text-ink';
  const errorClass = 'mt-1 text-sm text-danger-700';
  const primaryClass =
    'min-h-12 w-full rounded-xl bg-brand-600 px-5 py-3 text-[15px] font-bold text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

  const modes: Array<{ mode: LoginMode; label: string }> = [
    { mode: 'login', label: t('web.auth.modeLogin') },
    { mode: 'signup', label: t('web.auth.modeSignup') },
  ];

  return (
    <form onSubmit={onSubmit} noValidate className="mt-7 space-y-5">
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

      {flow.step === 'phone' ? (
        <>
          <div role="group" aria-label={t('web.auth.title')} className="grid grid-cols-2 gap-2">
            {modes.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={flow.mode === mode}
                onClick={() => {
                  setError(null);
                  setFieldErrors({});
                  dispatch({ type: 'setMode', mode });
                }}
                className={`min-h-11 rounded-lg border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  flow.mode === mode
                    ? 'border-brand-700 bg-brand-50 text-brand-900'
                    : 'border-line bg-surface text-ink-muted hover:bg-brand-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label={t('auth.verify')}
            className="grid grid-cols-2 border-b border-line"
          >
            {(
              [
                { value: 'email', label: t('auth.verifyByEmail') },
                { value: 'sms', label: t('auth.verifyByMobile') },
              ] as Array<{ value: VerificationChannel; label: string }>
            ).map(({ value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={channel === value}
                onClick={() => {
                  setError(null);
                  setFieldErrors({});
                  setChannel(value);
                }}
                className={`relative min-h-11 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  channel === value
                    ? 'font-bold text-brand-800'
                    : 'font-medium text-ink-muted hover:text-brand-800'
                }`}
              >
                {label}
                {channel === value ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-brand-600"
                  />
                ) : null}
              </button>
            ))}
          </div>
          {channel === 'sms' && (
            <p
              role="note"
              className="rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-sm font-medium text-accent-800"
            >
              {t('auth.mobileVerificationUnavailable')}
            </p>
          )}
          {fieldErrors.channel !== undefined && <p className={errorClass}>{fieldErrors.channel}</p>}

          {flow.mode === 'signup' && (
            <div>
              <label htmlFor="login-name" className={labelClass}>
                {t('web.auth.fullName')}
              </label>
              <input
                id="login-name"
                name="fullName"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder={t('web.auth.fullNamePlaceholder')}
                aria-invalid={fieldErrors.fullName !== undefined}
                className={`${inputClass} mt-1`}
              />
              {fieldErrors.fullName !== undefined && (
                <p className={errorClass}>{fieldErrors.fullName}</p>
              )}
            </div>
          )}

          {(channel === 'email' || flow.mode === 'signup') && (
            <div>
              <label htmlFor="login-email" className={labelClass}>
                {t('auth.email')}
              </label>
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('auth.emailPlaceholder')}
                aria-invalid={fieldErrors.email !== undefined}
                className={`${inputClass} mt-1`}
              />
              {fieldErrors.email !== undefined && <p className={errorClass}>{fieldErrors.email}</p>}
            </div>
          )}

          {(flow.mode === 'signup' || channel === 'sms') && (
            <div>
              <label htmlFor="login-phone" className={labelClass}>
                {t('auth.phone')}
              </label>
              <input
                id="login-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder={t('auth.phonePlaceholder')}
                aria-describedby="login-phone-hint"
                aria-invalid={fieldErrors.phone !== undefined}
                className={`${inputClass} mt-1`}
              />
              <p id="login-phone-hint" className="mt-1 text-sm text-ink-muted">
                {t('web.auth.phoneHint')}
              </p>
              {fieldErrors.phone !== undefined && <p className={errorClass}>{fieldErrors.phone}</p>}
            </div>
          )}
          {flow.mode === 'signup' && (
            <p className="text-sm text-ink-muted">{t('auth.bothRequired')}</p>
          )}

          <button type="submit" disabled={flow.busy || channel === 'sms'} className={primaryClass}>
            {flow.busy ? t('web.auth.sending') : t('auth.sendOtp')}
          </button>
        </>
      ) : (
        <>
          <div>
            <h2 className="text-lg font-extrabold text-ink">{t('web.auth.codeTitle')}</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {t('web.auth.codeSentToEmail', { email })}
            </p>
          </div>

          <div>
            <label htmlFor="login-code" className={labelClass}>
              {t('auth.otp')}
            </label>
            <input
              ref={codeInput}
              id="login-code"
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
                setError(null);
                setFieldErrors({});
                dispatch({ type: 'changePhone' });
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
