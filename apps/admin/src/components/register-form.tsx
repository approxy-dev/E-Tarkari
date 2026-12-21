'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import {
  fieldErrorKey,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  type ConsoleUser,
} from '../lib/auth';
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
import { MfaEnroll } from './mfa-enroll';
import { useSession } from './session-provider';

/**
 * Store-owner registration (T9.01 acceptance: owner registers →
 * enrolls → lands on the empty dashboard). The API endpoint exists
 * (`POST /auth/console/register`, T2.13): phone verified by a `signup`
 * SMS code, password set at registration, session issued in cookies.
 * Enrollment is offered immediately after (skippable — only admins are
 * forced), then the dashboard.
 */
type Step = 'phone' | 'details' | 'enroll';

export function RegisterForm() {
  const { locale, t } = useI18n();
  const { signIn } = useSession();
  const router = useRouter();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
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
    const normalized = normalizePhoneInput(phone);
    const normalizedEmail = normalizeEmailInput(email);
    if (normalized === null) {
      setError(t('validation.invalidPhone'));
      return;
    }
    if (normalizedEmail === null) {
      setError(t('validation.invalidEmail'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { email: normalizedEmail, channel: 'email', purpose: 'signup' },
      });
      setPhone(normalized);
      setEmail(normalizedEmail);
      setResendIn(result.resendAfterSeconds);
      setStep('details');
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const submitDetails = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedPhone = normalizePhoneInput(phone);
    const normalizedCode = normalizeCodeInput(code);
    const errors: Record<string, string> = {};
    if (fullName.trim().length < 2) errors.fullName = t('console.validation.nameTooShort');
    if (normalizeEmailInput(email) === null) {
      errors.email = t('console.validation.emailInvalid');
    }
    if (password.length < 10) errors.password = t('console.validation.passwordTooShort');
    if (password !== confirmPassword)
      errors.confirmPassword = t('console.validation.passwordMismatch');
    if (normalizedCode === null) errors.code = t('console.validation.codeInvalid');
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || normalizedPhone === null || normalizedCode === null) {
      if (normalizedPhone === null) setError(t('validation.invalidPhone'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await getApiClient().operations.registerStoreOwner({
        body: {
          phone: normalizedPhone,
          email: normalizeEmailInput(email) as string,
          channel: 'email',
          code: normalizedCode,
          fullName: fullName.trim(),
          password,
        },
      });
      setPassword('');
      setConfirmPassword('');
      signIn(session.user, session.expiresIn);
      setStep('enroll');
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

  const finishEnroll = (user: ConsoleUser, expiresIn: number) => {
    signIn(user, expiresIn);
    router.replace('/dashboard');
  };

  return (
    <AuthShell
      title={t('console.auth.registerTitle')}
      subtitle={t('console.auth.registerSubtitle')}
    >
      <div className="space-y-4">
        <ErrorBanner error={error} />
        {step === 'phone' ? (
          <form className="space-y-4" onSubmit={(event) => void sendCode(event)} noValidate>
            <Field
              id="register-phone"
              label={t('console.auth.phone')}
              hint={t('console.auth.phoneHint')}
            >
              <input
                id="register-phone"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder={t('auth.phonePlaceholder')}
                className={inputClassName}
              />
            </Field>
            <Field id="register-email-first" label={t('auth.email')}>
              <input
                id="register-email-first"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t('auth.emailPlaceholder')}
                className={inputClassName}
              />
            </Field>
            <p className="text-sm text-ink-muted">{t('auth.bothRequired')}</p>
            <p role="note" className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {t('auth.mobileVerificationUnavailable')}
            </p>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.sendingCode' : 'console.auth.sendCode')}
            </button>
          </form>
        ) : step === 'details' ? (
          <form className="space-y-4" onSubmit={(event) => void submitDetails(event)} noValidate>
            <p className="text-sm text-ink-muted">{t('web.auth.codeSentToEmail', { email })}</p>
            <Field
              id="register-name"
              label={t('console.auth.fullName')}
              error={fieldErrors.fullName}
            >
              <input
                id="register-name"
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder={t('console.auth.fullNamePlaceholder')}
                className={inputClassName}
              />
            </Field>
            <Field id="register-email" label={t('auth.email')} error={fieldErrors.email}>
              <input
                id="register-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field
              id="register-password"
              label={t('console.auth.password')}
              hint={t('console.auth.passwordHelp')}
              error={fieldErrors.password}
            >
              <input
                id="register-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field
              id="register-confirm"
              label={t('console.auth.confirmPassword')}
              error={fieldErrors.confirmPassword}
            >
              <input
                id="register-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className={inputClassName}
              />
            </Field>
            <Field id="register-code" label={t('console.auth.smsCode')} error={fieldErrors.code}>
              <input
                id="register-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`${inputClassName} text-center font-mono text-lg tracking-widest`}
              />
            </Field>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.creatingAccount' : 'console.auth.createAccount')}
            </button>
            <div className="flex items-center justify-between">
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
          <MfaEnroll
            required={false}
            onComplete={finishEnroll}
            onSkip={() => router.replace('/dashboard')}
          />
        )}
        {step !== 'enroll' ? (
          <p className="text-center text-sm text-ink-muted">
            {t('console.auth.haveAccount')}{' '}
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-800 underline"
            >
              {t('console.auth.loginLink')}
            </Link>
          </p>
        ) : null}
      </div>
    </AuthShell>
  );
}
