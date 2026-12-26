'use client';

import type { ApiSchema } from '@etarkari/shared/api-types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { normalizeCodeInput, recoveryCodesFile, type ConsoleUser } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { encodeQr } from '../lib/qr';
import {
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';

/**
 * TOTP enrollment (T9.01), shared by three entries:
 *   - admin login answered `mfaEnrollmentRequired` (no session yet;
 *     the enroll token names the account) — required, no skip;
 *   - owner just registered (session exists) — optional, skippable;
 *   - `/enroll` from the dashboard/profile nudge — optional.
 *
 * Secret hygiene: the secret and recovery codes live in component
 * state only, are shown exactly once, are never logged, stored or put
 * in a URL, and the secret is dropped from state as soon as enrollment
 * confirms. Recovery codes gate the continue button behind an explicit
 * "I have saved these" confirmation, with download/copy affordances.
 * Restarting enrollment (start again) replaces the pending secret
 * server-side, so a failed confirm can simply retry with a fresh code.
 */
export interface MfaEnrollProps {
  /** Present only in the no-session admin flow. */
  enrollToken?: string;
  required: boolean;
  onComplete: (user: ConsoleUser, expiresIn: number) => void;
  onSkip?: () => void;
  /**
   * Rotation proof for replacing an enabled factor (profile screen):
   * the account password plus a current code or recovery code,
   * collected before this mounts. Mounting starts enrollment, so
   * the proof must be complete by then; first-time enrollment and
   * the login/register flows pass nothing.
   */
  startBody?: ApiSchema<'TotpEnrollStartBody'>;
  /** Heading override (rotation reads differently from first setup). */
  title?: string;
  help?: string;
  /** Recovery-screen continue label override (profile stays put). */
  continueLabel?: string;
  /** Skip/back label override (profile returns to the proof form). */
  skipLabel?: string;
}

type Phase = 'starting' | 'enroll' | 'recovery';

function QrCode({ text, label }: { text: string; label: string }) {
  const qr = useMemo(() => encodeQr(text), [text]);
  if (qr === null) return null;
  const quiet = 4;
  const size = qr.size + quiet * 2;
  let path = '';
  qr.modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    });
  });
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      className="aspect-square h-auto w-full max-w-52 rounded-[14px] border border-line bg-white p-1"
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#14261a" />
    </svg>
  );
}

export function MfaEnroll({
  enrollToken,
  required,
  onComplete,
  onSkip,
  startBody,
  title,
  help,
  continueLabel,
  skipLabel,
}: MfaEnrollProps) {
  const { locale, t } = useI18n();
  const [phase, setPhase] = useState<Phase>('starting');
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copied, setCopied] = useState<'secret' | 'codes' | null>(null);
  const pendingSession = useRef<{ user: ConsoleUser; expiresIn: number } | null>(null);
  const startedRef = useRef(false);

  const start = useCallback(async () => {
    setPhase('starting');
    setError(null);
    try {
      const result = await getApiClient().operations.startTotpEnrollment({
        body: enrollToken ? { enrollToken } : (startBody ?? {}),
      });
      setSecret(result.secretBase32);
      setOtpauthUri(result.otpauthUri);
      setPhase('enroll');
    } catch (caught) {
      setError(renderApiError(caught, locale));
      setPhase('enroll');
    }
  }, [enrollToken, locale, startBody]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void start();
  }, [start]);

  const copy = async (text: string, which: 'secret' | 'codes') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
    } catch {
      // Clipboard can be unavailable; the text is on screen to copy by hand.
    }
  };

  const confirm = async () => {
    const normalized = normalizeCodeInput(code);
    if (normalized === null) {
      setError(t('console.validation.codeInvalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await getApiClient().operations.confirmTotpEnrollment({
        body: enrollToken ? { code: normalized, enrollToken } : { code: normalized },
      });
      pendingSession.current = { user: result.user, expiresIn: result.expiresIn };
      setRecoveryCodes(result.recoveryCodes);
      // The secret has done its job; drop it from state before the
      // recovery screen so it cannot linger or be re-shown.
      setSecret(null);
      setOtpauthUri(null);
      setCode('');
      setPhase('recovery');
    } catch (caught) {
      setError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const downloadCodes = () => {
    const blob = new Blob([recoveryCodesFile(recoveryCodes, t('console.enroll.recoveryTitle'))], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'etarkari-recovery-codes.txt';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  if (phase === 'recovery') {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-bold">{t('console.enroll.recoveryTitle')}</h2>
          <p className="mt-1 text-sm text-ink-muted">{t('console.enroll.recoveryHelp')}</p>
        </div>
        <ul className="grid grid-cols-1 gap-2 rounded-[14px] border border-line bg-brand-cream p-4 font-mono text-sm min-[380px]:grid-cols-2">
          {recoveryCodes.map((recoveryCode) => (
            <li key={recoveryCode} className="break-all">
              {recoveryCode}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButtonClassName} onClick={downloadCodes}>
            {t('console.enroll.downloadCodes')}
          </button>
          <button
            type="button"
            className={secondaryButtonClassName}
            onClick={() => void copy(recoveryCodes.join('\n'), 'codes')}
          >
            {copied === 'codes' ? t('console.enroll.copied') : t('console.enroll.copyCodes')}
          </button>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={savedConfirmed}
            onChange={(event) => setSavedConfirmed(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
          />
          <span>{t('console.enroll.savedConfirm')}</span>
        </label>
        <button
          type="button"
          disabled={!savedConfirmed}
          className={primaryButtonClassName}
          onClick={() => {
            const session = pendingSession.current;
            setRecoveryCodes([]);
            if (session) onComplete(session.user, session.expiresIn);
          }}
        >
          {continueLabel ?? t('console.enroll.continue')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold">
          {title ?? t(required ? 'console.enroll.requiredTitle' : 'console.enroll.title')}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          {help ?? t(required ? 'console.enroll.requiredHelp' : 'console.enroll.optionalHelp')}
        </p>
      </div>
      <ErrorBanner error={error} />
      {phase === 'starting' ? (
        <p role="status" className="text-sm text-ink-muted">
          {t('console.enroll.starting')}
        </p>
      ) : secret !== null && otpauthUri !== null ? (
        <>
          <div className="flex justify-center">
            <QrCode text={otpauthUri} label={t('console.a11y.qrCode')} />
          </div>
          <Field
            id="enroll-secret"
            label={t('console.enroll.secretLabel')}
            hint={t('console.enroll.secretHelp')}
          >
            <div className="flex flex-wrap gap-2">
              <input
                id="enroll-secret"
                readOnly
                value={secret.replace(/(.{4})/g, '$1 ').trim()}
                className={`${inputClassName} min-w-0 flex-1 basis-48 font-mono text-sm`}
                onFocus={(event) => event.target.select()}
              />
              <button
                type="button"
                className={secondaryButtonClassName}
                onClick={() => void copy(secret, 'secret')}
              >
                {copied === 'secret' ? t('console.enroll.copied') : t('console.enroll.copySecret')}
              </button>
            </div>
          </Field>
          <Field id="enroll-code" label={t('console.enroll.codeLabel')}>
            <input
              id="enroll-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className={`${inputClassName} text-center font-mono text-lg tracking-widest`}
            />
          </Field>
          <button
            type="button"
            disabled={busy}
            className={primaryButtonClassName}
            onClick={() => void confirm()}
          >
            {t(busy ? 'console.enroll.confirming' : 'console.enroll.confirm')}
          </button>
        </>
      ) : (
        <button type="button" className={primaryButtonClassName} onClick={() => void start()}>
          {t('common.retry')}
        </button>
      )}
      {!required && onSkip ? (
        <button
          type="button"
          className="inline-flex min-h-11 w-full items-center justify-center text-center text-sm font-medium text-brand-800 underline"
          onClick={onSkip}
        >
          {skipLabel ?? t('console.enroll.skip')}
        </button>
      ) : null}
    </div>
  );
}
