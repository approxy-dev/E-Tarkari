'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  buildMfaStartBody,
  buildProfileUpdate,
  mfaRequirement,
  validatePasswordChange,
  type Profile,
  type ProfileDraft,
  type TotpEnrollStartBody,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import { fieldErrorKey, isConsoleRole, type ConsoleUser } from '../lib/auth';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { LOCALES, type Locale } from '../lib/i18n';
import { canAccessSection, sectionById } from '../lib/nav';
import { AdminPageHeader, DetailRows } from './admin-shared';
import {
  ErrorBanner,
  Field,
  inputClassName,
  primaryButtonClassName,
  secondaryButtonClassName,
} from './auth-shell';
import { useI18n } from './i18n-provider';
import { MfaEnroll } from './mfa-enroll';
import { useSession } from './session-provider';
import { ErrorState, LoadingState } from './states';
import { SavedNote, StatusBadge } from './store-section';

/**
 * Profile & security (shared section): account details from
 * `GET /me` with name/email/language editing over `PATCH /me`
 * (phone and role are read-only — the API refuses to change them
 * here), password change (other sessions revoked, this one
 * continues), and two-factor enrollment / rotation reusing
 * {@link MfaEnroll}. Rotation proof (password + current code or
 * recovery code) is collected before the enroll component mounts,
 * because mounting starts enrollment. MFA status copy is honest
 * about the API exposing no enabled flag (`mfaRequirement`).
 */

type MfaMode = 'idle' | 'proof' | 'enroll-first' | 'enroll-rotate' | 'done';

const cardClassName = 'space-y-4 rounded-[18px] border border-line bg-surface p-5 shadow-card';

export function ProfileSection() {
  const { locale, t, setLocale } = useI18n();
  const { user, membership, signIn } = useSession();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<RenderedApiError | string | null>(null);
  const [saved, setSaved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<RenderedApiError | string | null>(null);
  const [passwordFieldErrors, setPasswordFieldErrors] = useState<Record<string, string>>({});
  const [passwordSaved, setPasswordSaved] = useState(false);

  const [mfaMode, setMfaMode] = useState<MfaMode>('idle');
  const [mfaPassword, setMfaPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRecoveryCode, setMfaRecoveryCode] = useState('');
  const [mfaUseRecovery, setMfaUseRecovery] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaStartBody, setMfaStartBody] = useState<TotpEnrollStartBody>({});
  const [mfaAttempt, setMfaAttempt] = useState(0);

  const allowed =
    user !== null &&
    isConsoleRole(user.role) &&
    (() => {
      const section = sectionById('profile');
      return section !== null && canAccessSection(section, user.role, membership);
    })();

  const load = useCallback(async () => {
    try {
      const result = await getApiClient().operations.getProfile();
      setProfile(result);
      setDraft({
        fullName: result.fullName,
        email: result.email ?? '',
        preferredLanguage: result.preferredLanguage,
      });
      setLoadError(null);
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (user === null || !isConsoleRole(user.role)) return null;
  if (!allowed) {
    return (
      <section className="rounded-[18px] border border-line bg-surface shadow-card p-6">
        <h1 className="console-page-title">{t('console.shell.forbiddenTitle')}</h1>
        <Link
          href="/dashboard"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
        >
          {t('console.shell.backToDashboard')}
        </Link>
      </section>
    );
  }

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (profile === null || draft === null || saving) return;
    const result = buildProfileUpdate(profile, draft);
    if (result.error !== null) {
      setSaved(false);
      setSaveError(
        result.error === 'nameTooShort'
          ? t('console.validation.nameTooShort')
          : result.error === 'emailInvalid'
            ? t('console.validation.emailInvalid')
            : t(`console.profile.validation.${result.error}`),
      );
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const updated = await getApiClient().operations.updateProfile({ body: result.body });
      setProfile(updated);
      setDraft({
        fullName: updated.fullName,
        email: updated.email ?? '',
        preferredLanguage: updated.preferredLanguage,
      });
      // The profile is the locale record; apply a language change now
      // instead of waiting for the next session bootstrap.
      if (updated.preferredLanguage !== locale) setLocale(updated.preferredLanguage);
      setSaved(true);
    } catch (caught) {
      setSaveError(renderApiError(caught, locale));
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (changingPassword) return;
    const invalid = validatePasswordChange(currentPassword, newPassword, confirmPassword);
    if (invalid !== null) {
      setPasswordSaved(false);
      setPasswordFieldErrors({});
      setPasswordError(
        invalid === 'currentRequired'
          ? t('console.validation.passwordRequired')
          : invalid === 'newTooShort'
            ? t('console.validation.passwordTooShort')
            : invalid === 'newTooLong'
              ? t('validation.password.tooLong')
              : invalid === 'mismatch'
                ? t('console.validation.passwordMismatch')
                : t('console.profile.password.validation.sameAsCurrent'),
      );
      return;
    }
    setChangingPassword(true);
    setPasswordError(null);
    setPasswordFieldErrors({});
    setPasswordSaved(false);
    try {
      await getApiClient().operations.consolePasswordChange({
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSaved(true);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const mapped: Record<string, string> = {};
      for (const field of rendered.fields) {
        const key = fieldErrorKey(field.field, field.rule);
        if (key !== null) mapped[field.field] = t(key);
      }
      setPasswordFieldErrors(mapped);
      setPasswordError(rendered);
    } finally {
      setChangingPassword(false);
    }
  };

  const clearMfaProof = () => {
    setMfaPassword('');
    setMfaCode('');
    setMfaRecoveryCode('');
    setMfaUseRecovery(false);
    setMfaError(null);
  };

  const startRotation = (event: FormEvent) => {
    event.preventDefault();
    const result = buildMfaStartBody({
      rotating: true,
      password: mfaPassword,
      code: mfaCode,
      recoveryCode: mfaRecoveryCode,
      useRecoveryCode: mfaUseRecovery,
    });
    if (result.error !== null) {
      setMfaError(
        result.error === 'passwordRequired'
          ? t('console.validation.passwordRequired')
          : result.error === 'codeInvalid'
            ? t('console.validation.codeInvalid')
            : t('console.validation.recoveryRequired'),
      );
      return;
    }
    setMfaError(null);
    setMfaStartBody(result.body);
    setMfaAttempt((attempt) => attempt + 1);
    setMfaMode('enroll-rotate');
  };

  const finishEnroll = (enrolledUser: ConsoleUser, expiresIn: number) => {
    // Confirm issued a fresh session in cookies; record it so the
    // refresh timer and shell identity match the new factor.
    signIn(enrolledUser, expiresIn);
    clearMfaProof();
    setMfaStartBody({});
    setMfaMode('done');
  };

  const cancelEnroll = () => {
    clearMfaProof();
    setMfaStartBody({});
    setMfaMode('idle');
  };

  const mfa = mfaRequirement(user.role);

  return (
    <div className="space-y-5">
      <AdminPageHeader title={t('console.nav.profile')} subtitle={t('console.profile.subtitle')} />
      <ErrorState error={loadError} onRetry={() => void load()} />

      <section className={cardClassName}>
        <h2 className="text-lg font-bold">{t('console.profile.detailsTitle')}</h2>
        {profile === null || draft === null ? (
          loadError === null ? (
            <LoadingState message={t('console.profile.loading')} />
          ) : null
        ) : (
          <>
            <DetailRows
              rows={[
                {
                  label: t('console.auth.phone'),
                  value: (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span>{profile.phone}</span>
                      <StatusBadge tone={profile.phoneVerified ? 'ok' : 'warn'}>
                        {t(
                          profile.phoneVerified
                            ? 'console.profile.phoneVerified'
                            : 'console.profile.phoneUnverified',
                        )}
                      </StatusBadge>
                    </span>
                  ),
                },
                { label: t('console.profile.role'), value: t(`console.roles.${profile.role}`) },
                {
                  label: t('console.profile.accountStatus'),
                  value: t(`console.profile.status.${profile.status}`),
                },
              ]}
            />
            <form onSubmit={(event) => void saveProfile(event)} noValidate className="space-y-4">
              <ErrorBanner error={saveError} />
              <SavedNote show={saved} message={t('console.profile.saved')} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="profile-name" label={t('console.auth.fullName')}>
                  <input
                    id="profile-name"
                    autoComplete="name"
                    value={draft.fullName}
                    onChange={(event) =>
                      setDraft((current) =>
                        current === null ? current : { ...current, fullName: event.target.value },
                      )
                    }
                    className={inputClassName}
                  />
                </Field>
                <Field
                  id="profile-email"
                  label={t('console.profile.email')}
                  hint={t('console.profile.emailHint')}
                >
                  <input
                    id="profile-email"
                    type="email"
                    autoComplete="email"
                    value={draft.email}
                    onChange={(event) =>
                      setDraft((current) =>
                        current === null ? current : { ...current, email: event.target.value },
                      )
                    }
                    className={inputClassName}
                  />
                </Field>
                <Field id="profile-language" label={t('console.profile.language')}>
                  <select
                    id="profile-language"
                    value={draft.preferredLanguage}
                    onChange={(event) =>
                      setDraft((current) =>
                        current === null
                          ? current
                          : { ...current, preferredLanguage: event.target.value as Locale },
                      )
                    }
                    className={inputClassName}
                  >
                    {LOCALES.map((candidate) => (
                      <option key={candidate} value={candidate} lang={candidate}>
                        {t(`web.languageNames.${candidate}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <button
                type="submit"
                disabled={saving}
                className={`${primaryButtonClassName} sm:w-auto`}
              >
                {t(saving ? 'console.profile.saving' : 'common.save')}
              </button>
            </form>
          </>
        )}
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <section className={cardClassName}>
          <div>
            <h2 className="text-lg font-bold">{t('console.profile.password.title')}</h2>
          </div>
          <form onSubmit={(event) => void changePassword(event)} noValidate className="space-y-4">
            <ErrorBanner error={passwordError} />
            <SavedNote show={passwordSaved} message={t('console.profile.password.saved')} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                id="profile-current-password"
                label={t('console.profile.password.current')}
                error={passwordFieldErrors.currentPassword}
              >
                <input
                  id="profile-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  className={inputClassName}
                />
              </Field>
              <Field
                id="profile-new-password"
                label={t('console.auth.newPassword')}
                hint={t('console.auth.passwordHelp')}
                error={passwordFieldErrors.newPassword}
              >
                <input
                  id="profile-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className={inputClassName}
                />
              </Field>
              <Field id="profile-confirm-password" label={t('console.auth.confirmPassword')}>
                <input
                  id="profile-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className={inputClassName}
                />
              </Field>
            </div>
            <button
              type="submit"
              disabled={changingPassword}
              className={`${primaryButtonClassName} sm:w-auto`}
            >
              {t(
                changingPassword
                  ? 'console.profile.password.submitting'
                  : 'console.profile.password.submit',
              )}
            </button>
          </form>
        </section>

        <section className={cardClassName}>
          <div>
            <h2 className="text-lg font-bold">{t('console.profile.mfa.title')}</h2>
            <p className="mt-1 max-w-prose text-sm text-ink-muted">
              {t(
                mfa === 'required'
                  ? 'console.profile.mfa.adminStatus'
                  : 'console.profile.mfa.storeStatus',
              )}
            </p>
          </div>
          <SavedNote show={mfaMode === 'done'} message={t('console.profile.mfa.done')} />

          {mfaMode === 'idle' || mfaMode === 'done' ? (
            <div className="flex flex-wrap gap-2">
              {mfa === 'optional-unknown' ? (
                <button
                  type="button"
                  className={secondaryButtonClassName}
                  onClick={() => {
                    setMfaStartBody({});
                    setMfaAttempt((attempt) => attempt + 1);
                    setMfaMode('enroll-first');
                  }}
                >
                  {t('console.profile.mfa.firstTime')}
                </button>
              ) : null}
              <button
                type="button"
                className={secondaryButtonClassName}
                onClick={() => setMfaMode('proof')}
              >
                {t('console.profile.mfa.rotate')}
              </button>
            </div>
          ) : mfaMode === 'proof' ? (
            <form onSubmit={startRotation} noValidate className="space-y-4">
              <p className="max-w-prose text-sm text-ink-muted">
                {t('console.profile.mfa.rotateHelp')}
              </p>
              <ErrorBanner error={mfaError} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="profile-mfa-password" label={t('console.auth.password')}>
                  <input
                    id="profile-mfa-password"
                    type="password"
                    autoComplete="current-password"
                    value={mfaPassword}
                    onChange={(event) => setMfaPassword(event.target.value)}
                    className={inputClassName}
                  />
                </Field>
                {mfaUseRecovery ? (
                  <Field
                    id="profile-mfa-recovery"
                    label={t('console.auth.recoveryCode')}
                    hint={t('console.auth.recoveryHelp')}
                  >
                    <input
                      id="profile-mfa-recovery"
                      autoComplete="one-time-code"
                      value={mfaRecoveryCode}
                      onChange={(event) => setMfaRecoveryCode(event.target.value)}
                      className={`${inputClassName} font-mono`}
                    />
                  </Field>
                ) : (
                  <Field id="profile-mfa-code" label={t('console.auth.totpCode')}>
                    <input
                      id="profile-mfa-code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={mfaCode}
                      onChange={(event) => setMfaCode(event.target.value)}
                      className={`${inputClassName} text-center font-mono text-lg tracking-widest`}
                    />
                  </Field>
                )}
              </div>
              <button
                type="button"
                className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-brand-800 underline"
                onClick={() => setMfaUseRecovery((current) => !current)}
              >
                {t(mfaUseRecovery ? 'console.auth.useTotpCode' : 'console.auth.useRecoveryCode')}
              </button>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={secondaryButtonClassName}>
                  {t('console.profile.mfa.startRotate')}
                </button>
                <button type="button" className={secondaryButtonClassName} onClick={cancelEnroll}>
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          ) : (
            <MfaEnroll
              key={mfaAttempt}
              required={false}
              startBody={mfaMode === 'enroll-rotate' ? mfaStartBody : undefined}
              title={t(
                mfaMode === 'enroll-rotate'
                  ? 'console.profile.mfa.rotate'
                  : 'console.profile.mfa.firstTime',
              )}
              help={t(
                mfaMode === 'enroll-rotate'
                  ? 'console.profile.mfa.rotateHelp'
                  : 'console.profile.mfa.firstTimeHelp',
              )}
              continueLabel={t('console.profile.mfa.continue')}
              skipLabel={t('common.cancel')}
              onComplete={finishEnroll}
              onSkip={cancelEnroll}
            />
          )}
        </section>
      </div>
    </div>
  );
}
