'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import { fieldErrorKey, normalizeCodeInput, normalizeEmailInput } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  AuthShell,
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * Console password reset (T9.01): `reset_password` SMS code + new
 * password. This is also the provisioned-staff first-login path
 * (T3.03: staff accounts are created without a password), so the
 * foundation ships it rather than stranding staff until T9.06. The
 * API revokes every session on reset; the page ends at a sign-in link.
 */
type Step = 'phone' | 'details' | 'done';

export function ResetForm() {
  const { locale, t } = useI18n();
  const [step, setStep] = useState<Step>('phone');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  const sendCode = async (event?: FormEvent) => {
    event?.preventDefault();
    const normalized = normalizeEmailInput(email);
    if (normalized === null) {
      setError(t('validation.invalidEmail'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { email: normalized, channel: 'email', purpose: 'reset_password' },
      });
      setEmail(normalized);
      setResendIn(result.resendAfterSeconds);
      setStep('details');
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedEmail = normalizeEmailInput(email);
    const normalizedCode = normalizeCodeInput(code);
    const errors: Record<string, string> = {};
    if (password.length < 10) errors.newPassword = t('console.validation.passwordTooShort');
    if (password !== confirmPassword)
      errors.confirmPassword = t('console.validation.passwordMismatch');
    if (normalizedCode === null) errors.code = t('console.validation.codeInvalid');
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || normalizedEmail === null || normalizedCode === null)
      return;
    setBusy(true);
    setError(null);
    try {
      await getApiClient().operations.consolePasswordReset({
        body: {
          email: normalizedEmail,
          channel: 'email',
          code: normalizedCode,
          newPassword: password,
        },
      });
      setPassword('');
      setConfirmPassword('');
      setStep('done');
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped: Record<string, string> = {};
      for (const field of rendered.fields) {
        const key = fieldErrorKey(field.field, field.rule);
        if (key !== null) mapped[field.field] = t(key);
      }
      setFieldErrors(mapped);
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={t('console.auth.resetTitle')} subtitle={t('console.auth.resetSubtitle')}>
      <div className="space-y-4">
        <ErrorBanner error={error} />
        {step === 'phone' ? (
          <form className="space-y-4" onSubmit={(event) => void sendCode(event)} noValidate>
            <Field id="reset-email" label={t('auth.email')}>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('auth.emailPlaceholder')}
                className={inputClassName}
              />
            </Field>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.sendingCode' : 'console.auth.sendCode')}
            </button>
          </form>
        ) : step === 'details' ? (
          <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
            <p>
              <span className="console-chip break-all">
                {t('web.auth.codeSentToEmail', { email })}
              </span>
            </p>
            <Field id="reset-code" label={t('console.auth.smsCode')} error={fieldErrors.code}>
              <input
                id="reset-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`${inputClassName} text-center font-mono text-xl tracking-[0.3em]`}
              />
            </Field>
            <Field
              id="reset-password"
              label={t('console.auth.newPassword')}
              hint={t('console.auth.passwordHelp')}
              error={fieldErrors.newPassword}
            >
              <input
                id="reset-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field
              id="reset-confirm"
              label={t('console.auth.confirmPassword')}
              error={fieldErrors.confirmPassword}
            >
              <input
                id="reset-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.resetting' : 'console.auth.resetSubmit')}
            </button>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-ink-muted underline"
                onClick={() => setStep('phone')}
              >
                {t('console.auth.changePhone')}
              </button>
              <button
                type="button"
                disabled={busy || resendIn > 0}
                className={secondaryButtonClassName}
                onClick={() => void sendCode()}
              >
                {resendIn > 0
                  ? t('console.auth.resendIn', { seconds: resendIn })
                  : t('console.auth.resendCode')}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <p
              role="status"
              className="flex items-center gap-3 rounded-lg border border-brand-600/30 bg-brand-50 px-4 py-3.5 text-sm font-semibold text-brand-900"
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 13l4 4L19 7" />
                </svg>
              </span>
              {t('console.auth.resetDone')}
            </p>
            <Link href="/login" className={`${primaryButtonClassName} block text-center`}>
              {t('console.auth.loginLink')}
            </Link>
          </div>
        )}
        {step !== 'done' ? (
          <p className="text-center text-sm text-ink-muted">
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-800 underline"
            >
              {t('console.auth.backToLogin')}
            </Link>
          </p>
        ) : null}
      </div>
    </AuthShell>
  );
}
