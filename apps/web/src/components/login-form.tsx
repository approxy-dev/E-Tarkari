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
  normalizePhoneInput,
  type LoginMode,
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
    const normalized = normalizePhoneInput(phone);
    if (normalized === null) {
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
        body: { phone: normalized, purpose: flow.mode, language: locale },
      });
      setCode('');
      dispatch({ type: 'codeSent', resendAfterSeconds: result.resendAfterSeconds });
    } catch (caught) {
      dispatch({ type: 'requestFailed' });
      showError(caught);
    }
  }

  async function verifyCode(): Promise<void> {
    const normalizedPhone = normalizePhoneInput(phone);
    const normalizedCode = normalizeCodeInput(code);
    if (normalizedPhone === null) {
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
                phone: normalizedPhone,
                purpose: 'signup',
                code: normalizedCode,
                fullName: fullName.trim(),
                preferredLanguage: locale,
              }
            : { phone: normalizedPhone, purpose: 'login', code: normalizedCode },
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
    'w-full rounded-lg border border-line bg-surface px-4 py-3 text-base shadow-sm placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';
  const labelClass = 'block text-sm font-medium text-neutral-700';
  const errorClass = 'mt-1 text-sm text-danger-700';
  const primaryClass =
    'w-full rounded-lg bg-brand-600 px-5 py-3 font-medium text-white shadow-sm hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700';

  const modes: Array<{ mode: LoginMode; label: string }> = [
    { mode: 'login', label: t('web.auth.modeLogin') },
    { mode: 'signup', label: t('web.auth.modeSignup') },
  ];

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
                className={`min-h-10 rounded-lg border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  flow.mode === mode
                    ? 'border-brand-700 bg-brand-50 text-brand-900'
                    : 'border-line bg-surface text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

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

          <button type="submit" disabled={flow.busy} className={primaryClass}>
            {flow.busy ? t('web.auth.sending') : t('auth.sendOtp')}
          </button>
        </>
      ) : (
        <>
          <div>
            <h2 className="text-lg font-semibold text-neutral-900">{t('web.auth.codeTitle')}</h2>
            <p className="mt-1 text-sm text-neutral-600">
              {t('web.auth.codeSentTo', {
                phone: localizeDigits(normalizePhoneInput(phone) ?? phone, locale === 'ne'),
              })}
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
              className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-ink-muted disabled:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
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
              className="inline-flex min-h-10 items-center py-2 font-medium text-neutral-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {t('web.auth.changePhone')}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
