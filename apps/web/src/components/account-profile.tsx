'use client';

import { LANGUAGE_STORAGE_KEY, localizeDigits } from '@etarkari/shared/i18n';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  judgeProfileForm,
  maskPhone,
  type Profile,
  type ProfileFieldError,
  type ProfileFormValues,
} from '../lib/account';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { LOCALES, LOCALE_COOKIE, localePath, switchLocalePath, type Locale } from '../lib/i18n';
import {
  AccountShell,
  accountCardClass,
  accountErrorClass,
  accountInputClass,
  accountLabelClass,
} from './account-shell';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { useToast } from './toast-provider';

/**
 * Profile edit (T8.07, API T2.15): name, email, preferred
 * language; phone masked and read-only (it is the OTP login
 * identifier — the API cannot change it here). Saving a new
 * language persists it to the profile *and* switches the route
 * locale (plus the preference cookie), so the page the customer
 * lands on is in the language they just chose. Only changed
 * fields are PATCHed (`judgeProfileForm`).
 */
export function ProfileForm({ profile: initialProfile }: { profile: Profile }) {
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const { locale, t } = useI18n();
  const { applyProfile } = useSession();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname() ?? localePath(locale, '/account/profile');
  const [values, setValues] = useState<ProfileFormValues>({
    fullName: profile.fullName,
    email: profile.email ?? '',
    preferredLanguage: profile.preferredLanguage,
  });
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldError[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const judgement = judgeProfileForm(values, profile);
    setFieldErrors(judgement.errors);
    setFormError(null);
    setNotice(null);
    if (judgement.errors.length > 0) return;
    if (judgement.unchanged || judgement.body === null) {
      setNotice(t('web.account.profile.noChanges'));
      return;
    }
    setSaving(true);
    try {
      const updated = await getApiClient().operations.updateProfile({ body: judgement.body });
      setProfile(updated);
      applyProfile(updated);
      toast.push(t('web.account.profile.saved'), 'success');
      if (updated.preferredLanguage !== locale) {
        const target: Locale = updated.preferredLanguage;
        try {
          window.localStorage.setItem(LANGUAGE_STORAGE_KEY, target);
        } catch {
          // Preference persistence is best-effort; navigation still happens.
        }
        document.cookie = `${LOCALE_COOKIE}=${target}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
        router.push(switchLocalePath(pathname, '', target));
      } else {
        setValues({
          fullName: updated.fullName,
          email: updated.email ?? '',
          preferredLanguage: updated.preferredLanguage,
        });
        setNotice(t('web.account.profile.saved'));
      }
    } catch (error) {
      // EMAIL_TAKEN and friends render localised from errors.<CODE>.
      setFormError(renderApiError(error, locale).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-5">
      <div>
        <label htmlFor="profile-fullName" className={accountLabelClass}>
          {t('web.account.profile.fullName')}{' '}
          <span className="font-normal text-ink-muted">({t('common.required')})</span>
        </label>
        <input
          id="profile-fullName"
          type="text"
          autoComplete="name"
          value={values.fullName}
          aria-invalid={fieldErrors.includes('fullName')}
          aria-describedby={fieldErrors.includes('fullName') ? 'profile-fullName-error' : undefined}
          onChange={(event) =>
            setValues((current) => ({ ...current, fullName: event.target.value }))
          }
          className={`${accountInputClass} mt-1`}
        />
        {fieldErrors.includes('fullName') ? (
          <p id="profile-fullName-error" role="alert" className={accountErrorClass}>
            {t('web.account.profile.nameInvalid')}
          </p>
        ) : null}
      </div>

      <div>
        <label htmlFor="profile-email" className={accountLabelClass}>
          {t('web.account.profile.email')}{' '}
          <span className="font-normal text-ink-muted">({t('common.optional')})</span>
        </label>
        <input
          id="profile-email"
          type="email"
          autoComplete="email"
          value={values.email}
          placeholder={t('web.account.profile.emailPlaceholder')}
          aria-invalid={fieldErrors.includes('email')}
          aria-describedby={
            fieldErrors.includes('email') ? 'profile-email-error' : 'profile-email-hint'
          }
          onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))}
          className={`${accountInputClass} mt-1`}
        />
        <p id="profile-email-hint" className="mt-1 text-sm text-ink-muted">
          {t('web.account.profile.emailHint')}
        </p>
        {fieldErrors.includes('email') ? (
          <p id="profile-email-error" role="alert" className={accountErrorClass}>
            {t('web.account.profile.emailInvalid')}
          </p>
        ) : null}
      </div>

      <div>
        <label htmlFor="profile-phone" className={accountLabelClass}>
          {t('web.account.profile.phone')}
          {profile.phoneVerified ? (
            <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-900">
              {t('web.account.profile.phoneVerified')}
            </span>
          ) : null}
        </label>
        <input
          id="profile-phone"
          type="tel"
          readOnly
          aria-readonly="true"
          value={localizeDigits(maskPhone(profile.phone), locale === 'ne')}
          aria-describedby="profile-phone-hint"
          className={`${accountInputClass} mt-1 bg-neutral-100 text-ink-muted`}
        />
        <p id="profile-phone-hint" className="mt-1 text-sm text-ink-muted">
          {t('web.account.profile.phoneHint')}
        </p>
      </div>

      <fieldset>
        <legend className={accountLabelClass}>{t('web.account.profile.language')}</legend>
        <p className="mt-1 text-sm text-ink-muted">{t('web.account.profile.languageHint')}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {LOCALES.map((target) => {
            const selected = values.preferredLanguage === target;
            return (
              <label
                key={target}
                className={`cursor-pointer rounded-lg border px-4 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
                  selected
                    ? 'border-brand-700 bg-brand-50 font-semibold text-brand-900'
                    : 'border-line bg-surface text-ink hover:bg-neutral-100'
                }`}
              >
                <input
                  type="radio"
                  name="profile-language"
                  value={target}
                  checked={selected}
                  onChange={() =>
                    setValues((current) => ({ ...current, preferredLanguage: target }))
                  }
                  className="sr-only"
                />
                <span lang={target}>{t(`web.languageNames.${target}`)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {formError !== null ? (
        <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm text-danger-700">
          {formError}
        </p>
      ) : null}
      {notice !== null ? (
        <p role="status" className="rounded-lg bg-brand-50 p-3 text-sm text-brand-900">
          {notice}
        </p>
      ) : null}

      <button type="submit" disabled={saving} className={primaryButtonClass}>
        {saving ? t('web.account.profile.saving') : t('web.account.profile.save')}
      </button>
    </form>
  );
}

/**
 * Account deletion danger zone (T8.07, API T2.15 `DELETE /me`):
 * consequences first, then an explicit acknowledge checkbox
 * before the destructive button arms. The API anonymises,
 * scrubs addresses, removes device tokens and revokes every
 * session; 409 `ACCOUNT_HAS_ACTIVE_ORDERS` renders localised.
 * On success the local session is dropped (no logout call — the
 * server session is already gone) and the customer lands home.
 */
export function DangerZone() {
  const { locale, t } = useI18n();
  const { clearSession } = useSession();
  const toast = useToast();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const consequences = [
    t('web.account.danger.consequenceProfile'),
    t('web.account.danger.consequenceOrders'),
    t('web.account.danger.consequenceWallet'),
    t('web.account.danger.consequenceRejoin'),
  ];

  const deleteAccount = async () => {
    if (!acknowledged || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await getApiClient().operations.deleteAccount();
      toast.push(t('web.account.danger.deleted'), 'success');
      clearSession();
      router.push(localePath(locale, '/'));
    } catch (caught) {
      setError(renderApiError(caught, locale).message);
      setDeleting(false);
    }
  };

  return (
    <section
      aria-labelledby="account-danger-title"
      className="mt-8 rounded-xl border border-danger-600 bg-danger-50 p-5"
    >
      <h2 id="account-danger-title" className="text-lg font-semibold text-danger-700">
        {t('web.account.danger.title')}
      </h2>
      <p className="mt-1 text-sm text-ink">{t('web.account.danger.description')}</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink">
        {consequences.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-4 rounded-lg border border-danger-600 bg-surface px-4 py-2 font-medium text-danger-700 hover:bg-danger-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-600"
        >
          {t('web.account.danger.start')}
        </button>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="font-semibold text-ink">{t('web.account.danger.confirmTitle')}</p>
          <label className="flex items-start gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-danger-600"
            />
            {t('web.account.danger.acknowledge')}
          </label>
          {error !== null ? (
            <p role="alert" className="rounded-lg bg-surface p-3 text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!acknowledged || deleting}
              onClick={() => void deleteAccount()}
              className="rounded-lg bg-danger-600 px-4 py-2 font-medium text-white hover:bg-danger-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {deleting ? t('web.account.danger.deleting') : t('web.account.danger.confirmButton')}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => {
                setOpen(false);
                setAcknowledged(false);
                setError(null);
              }}
              className={secondaryButtonClass}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function AccountProfile() {
  const { locale, t } = useI18n();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);

  const load = useCallback(async () => {
    try {
      setProfile(await getApiClient().operations.getProfile());
      setError(null);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AccountShell
      title={t('web.account.profile.title')}
      description={t('web.account.profile.description')}
    >
      {profile !== null ? (
        <>
          <div className={accountCardClass}>
            <ProfileForm key={profile.id} profile={profile} />
          </div>
          <DangerZone />
        </>
      ) : error !== null ? (
        <SectionError
          title={t('web.account.profile.errorTitle')}
          error={error}
          onRetry={() => void load()}
        />
      ) : (
        <EmptyState
          title={t('common.loading')}
          description={t('web.account.profile.description')}
        />
      )}
    </AccountShell>
  );
}
