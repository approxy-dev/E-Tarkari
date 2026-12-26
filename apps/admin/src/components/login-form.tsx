'use client';

import { toAsciiDigits } from '@etarkari/shared/i18n';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { getApiClient } from '../lib/api';
import {
  classifyLoginResponse,
  normalizeCodeInput,
  sanitizeNext,
  type ConsoleUser,
} from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  AuthShell,
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';
import { MfaEnroll } from './mfa-enroll';
import { useSession } from './session-provider';

/**
 * Console login (T9.01): identifier + password, then whichever second
 * step the API demands — TOTP/recovery-code challenge for an enrolled
 * account, or the enrollment-required interstitial for an admin with
 * no factor (no session exists until enrollment confirms). Purpose
 * tokens live in state only. The `next` target is read from
 * `window.location` after mount (not `useSearchParams`, which bails
 * the route out of SSR) and sanitised to a same-site path.
 */
type Step =
  | { kind: 'credentials' }
  | { kind: 'totp'; mfaToken: string }
  | { kind: 'enroll'; enrollToken: string };

export function LoginForm() {
  const { locale, t } = useI18n();
  const { status, wrongRole, signIn } = useSession();
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: 'credentials' });
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | string | null>(null);
  const [next, setNext] = useState('/dashboard');
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNext(sanitizeNext(params.get('next')));
    setExpired(params.get('expired') === '1');
  }, []);

  const finish = (user: ConsoleUser, expiresIn: number) => {
    signIn(user, expiresIn);
    router.replace(next);
  };

  const submitCredentials = async (event: FormEvent) => {
    event.preventDefault();
    if (identifier.trim() === '') {
      setError(t('console.validation.identifierRequired'));
      return;
    }
    if (password === '') {
      setError(t('console.validation.passwordRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await getApiClient().operations.consoleLogin({
        body: { identifier: toAsciiDigits(identifier.trim()), password },
      });
      const outcome = classifyLoginResponse(response);
      if (outcome === null) {
        setError(renderApiError(new Error('unexpected login response'), locale));
      } else if (outcome.kind === 'session') {
        finish(outcome.user, outcome.expiresIn);
      } else if (outcome.kind === 'mfa_required') {
        setPassword('');
        setStep({ kind: 'totp', mfaToken: outcome.mfaToken });
      } else {
        setPassword('');
        setStep({ kind: 'enroll', enrollToken: outcome.enrollToken });
      }
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const submitTotp = async (event: FormEvent) => {
    event.preventDefault();
    if (step.kind !== 'totp') return;
    const body = useRecovery
      ? code.trim() === ''
        ? null
        : { mfaToken: step.mfaToken, recoveryCode: code.trim() }
      : (() => {
          const normalized = normalizeCodeInput(code);
          return normalized === null ? null : { mfaToken: step.mfaToken, code: normalized };
        })();
    if (body === null) {
      setError(
        t(useRecovery ? 'console.validation.recoveryRequired' : 'console.validation.codeInvalid'),
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const session = await getApiClient().operations.consoleLoginTotp({ body });
      finish(session.user, session.expiresIn);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  if (step.kind === 'enroll') {
    return (
      <AuthShell
        eyebrow={t('console.auth.signIn')}
        title={t('console.auth.welcomeBack')}
        subtitle={t('console.auth.welcomeBackHelp')}
        restrictedNote
      >
        <MfaEnroll enrollToken={step.enrollToken} required onComplete={finish} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow={t('console.auth.signIn')}
      title={t('console.auth.welcomeBack')}
      subtitle={t('console.auth.welcomeBackHelp')}
      restrictedNote
    >
      <div className="space-y-4">
        {status === 'authenticated' ? (
          <div className="rounded-lg border border-brand-600/30 bg-brand-50 px-4 py-3 text-sm">
            <p>{t('console.auth.alreadySignedIn')}</p>
            <Link
              href="/dashboard"
              className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-800 underline"
            >
              {t('console.auth.goToDashboard')}
            </Link>
          </div>
        ) : null}
        {expired && status !== 'authenticated' ? (
          <p
            role="status"
            className="rounded-lg border border-accent-600/30 bg-accent-50 px-4 py-3 text-sm font-medium text-ink"
          >
            {t('console.states.sessionExpired')}
          </p>
        ) : null}
        {wrongRole ? <ErrorBanner error={t('console.auth.wrongRole')} /> : null}
        <ErrorBanner error={error} />
        <ol className="flex flex-wrap gap-2 text-sm" aria-label={t('console.auth.loginTitle')}>
          <li
            aria-current={step.kind === 'credentials' ? 'step' : undefined}
            className={`inline-flex min-h-9 items-center gap-2 rounded-full px-3 py-1.5 font-semibold ${
              step.kind === 'credentials' ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-900'
            }`}
          >
            <span aria-hidden="true">{1}</span>
            {t('console.auth.credentialsStep')}
          </li>
          <li
            aria-current={step.kind === 'totp' ? 'step' : undefined}
            className={`inline-flex min-h-9 items-center gap-2 rounded-full px-3 py-1.5 font-semibold ${
              step.kind === 'totp' ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink-muted'
            }`}
          >
            <span aria-hidden="true">{2}</span>
            {t('console.auth.mfaStep')}
            <span className="text-xs opacity-80">({t('console.auth.mfaAdmins')})</span>
          </li>
        </ol>
        {step.kind === 'credentials' ? (
          <form
            className="space-y-4"
            onSubmit={(event) => void submitCredentials(event)}
            noValidate
          >
            <Field id="login-identifier" label={t('console.auth.email')}>
              <input
                id="login-identifier"
                autoComplete="username"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder={t('console.auth.emailPlaceholder')}
                className={inputClassName}
              />
            </Field>
            <Field id="login-password" label={t('console.auth.password')}>
              <span className="relative block">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder={t('console.auth.passwordPlaceholder')}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className={`${inputClassName} pr-20`}
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((current) => !current)}
                  className="absolute right-1 top-1/2 inline-flex min-h-11 -translate-y-1/2 items-center rounded-lg px-3 text-sm font-bold text-brand-800 hover:bg-brand-50"
                >
                  {t(
                    showPassword ? 'mobile.riderMoneyAccountHide' : 'mobile.riderMoneyAccountShow',
                  )}
                </button>
              </span>
            </Field>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.signingIn' : 'console.auth.continue')}
              <span aria-hidden="true">→</span>
            </button>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <Link
                href="/reset-password"
                className="inline-flex min-h-11 items-center px-1 font-medium text-brand-800 underline-offset-2 hover:underline"
              >
                {t('console.auth.forgotPassword')}
              </Link>
            </div>
            <p className="rounded-lg bg-brand-50 px-4 py-3 text-[13px] leading-relaxed text-ink-muted">
              {t('console.auth.firstTimeStaff')}
            </p>
            <p className="text-center text-sm text-ink-muted">
              {t('console.auth.noAccount')}{' '}
              <Link
                href="/register"
                className="inline-flex min-h-11 items-center px-1 font-semibold text-brand-800 underline"
              >
                {t('console.auth.registerLink')}
              </Link>
            </p>
          </form>
        ) : (
          <form className="space-y-4" onSubmit={(event) => void submitTotp(event)} noValidate>
            <div>
              <h2 className="font-display text-xl font-bold">{t('console.auth.totpTitle')}</h2>
              <p className="mt-1 text-sm text-ink-muted">
                {t(useRecovery ? 'console.auth.recoveryHelp' : 'console.auth.totpHelp')}
              </p>
            </div>
            <Field
              id="login-code"
              label={t(useRecovery ? 'console.auth.recoveryCode' : 'console.auth.totpCode')}
            >
              <input
                id="login-code"
                inputMode={useRecovery ? 'text' : 'numeric'}
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`${inputClassName} text-center font-mono text-xl tracking-[0.3em]`}
              />
            </Field>
            <button type="submit" disabled={busy} className={primaryButtonClassName}>
              {t(busy ? 'console.auth.verifying' : 'console.auth.verify')}
            </button>
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 font-medium text-brand-800 underline"
                onClick={() => {
                  setUseRecovery((current) => !current);
                  setCode('');
                  setError(null);
                }}
              >
                {t(useRecovery ? 'console.auth.useTotpCode' : 'console.auth.useRecoveryCode')}
              </button>
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 font-medium text-ink-muted underline"
                onClick={() => {
                  setStep({ kind: 'credentials' });
                  setCode('');
                  setError(null);
                }}
              >
                {t('console.auth.backToLogin')}
              </button>
            </div>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
