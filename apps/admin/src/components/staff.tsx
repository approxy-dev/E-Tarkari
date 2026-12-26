'use client';

import { pickLocalized } from '@etarkari/shared/i18n';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { getApiClient } from '../lib/api';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import {
  STAFF_ROLES,
  buildCreateStaffBody,
  canManageStaff,
  createdStaffGuidance,
  emptyStaffDraft,
  mapStaffServerErrors,
  otherStaffRole,
  sortStaff,
  staffCounts,
  staffStatusTone,
  validateStaffDraft,
  type StaffDraft,
  type StaffFieldErrors,
  type StaffMember,
  type StaffRole,
} from '../lib/staff';
import {
  ErrorBanner,
  Field,
  inputClassName,
  secondaryButtonClassName,
  useDialogFocus,
} from './auth-shell';
import { ErrorState } from './states';
import { useI18n } from './i18n-provider';
import { MetaChip, useMoneyFormatters } from './money-shared';
import { useSession } from './session-provider';
import { SavedNote, StatusBadge, useStoreSection } from './store-section';

/**
 * Staff management (T9.06), on the T3.03 provisioning API as it
 * stands. The owner adds a person by name + their own mobile number
 * and a store role (manager/staff); there is no temporary password —
 * a new account is passwordless and its first login is the
 * `reset_password` SMS-code flow shipped in T9.01, so the screen's
 * job after a create is telling the owner exactly what to pass on
 * (and whether the account was new or reused, from `userCreated`).
 * Managers see the same list read-only (the API answers them; plain
 * staff and the platform admin get the forbidden panel from the
 * section gate, matching the guard + service). Role flips and
 * removal confirm inline with the consequence spelled out; removal
 * ends this store's access only — account, password and history
 * survive (membership-row delete server-side).
 */

const FIRST_LOGIN_STEP_KEYS = ['step1', 'step2', 'step3', 'step4'] as const;

function FirstLoginSteps({ phone }: { phone: string }) {
  const { t } = useI18n();
  const fmt = useMoneyFormatters();
  return (
    <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink">
      {FIRST_LOGIN_STEP_KEYS.map((step) => (
        <li key={step}>
          {t(`console.staff.firstLoginSteps.${step}`, { phone: fmt.digits(phone) })}
        </li>
      ))}
    </ol>
  );
}

/** The steps as plain text for the copy affordance (no secrets in it). */
function firstLoginStepsText(t: ReturnType<typeof useI18n>['t'], phone: string): string {
  const lines = FIRST_LOGIN_STEP_KEYS.map(
    (step, index) => `${index + 1}. ${t(`console.staff.firstLoginSteps.${step}`, { phone })}`,
  );
  return [t('console.staff.firstLoginTitle'), ...lines].join('\n');
}

function CreatedGuidance({ member, onDismiss }: { member: StaffMember; onDismiss: () => void }) {
  const { t } = useI18n();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const kind = createdStaffGuidance(member.userCreated);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(firstLoginStepsText(t, member.phone));
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <section
      role="status"
      className="rounded-[18px] border border-brand-600/40 bg-brand-50 p-5 shadow-card"
    >
      <h2 className="text-lg font-bold">
        {t(
          kind === 'newAccount'
            ? 'console.staff.createdNewTitle'
            : 'console.staff.createdExistingTitle',
          { name: member.fullName },
        )}
      </h2>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">
        {t(
          kind === 'newAccount'
            ? 'console.staff.createdNewHelp'
            : 'console.staff.createdExistingHelp',
        )}
      </p>
      <FirstLoginSteps phone={member.phone} />
      <p className="mt-2 max-w-prose text-sm text-ink-muted">{t('console.staff.firstLoginNote')}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
          onClick={() => void copy()}
        >
          {t('console.staff.copySteps')}
        </button>
        <button type="button" className={secondaryButtonClassName} onClick={onDismiss}>
          {t('console.staff.dismiss')}
        </button>
        {copyState !== 'idle' ? (
          <span role="status" className="text-sm font-medium text-brand-900">
            {t(copyState === 'copied' ? 'console.staff.copied' : 'console.staff.copyFailed')}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function StaffForm({
  existing,
  onSubmit,
  onCancel,
}: {
  existing: StaffMember[];
  onSubmit: (draft: StaffDraft) => Promise<void>;
  onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState<StaffDraft>(emptyStaffDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<StaffFieldErrors>({});

  const fieldError = (field: keyof StaffDraft): string | undefined => {
    const key = fieldErrors[field];
    return key === undefined ? undefined : t(`console.staff.validation.${key}`);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateStaffDraft(draft, existing);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(draft);
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      setFieldErrors(mapStaffServerErrors(rendered));
      setError(rendered);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4 rounded-[18px] border border-line bg-surface p-5 shadow-card"
      onSubmit={(event) => void submit(event)}
      noValidate
    >
      <div>
        <h2 className="text-lg font-bold">{t('console.staff.formTitle')}</h2>
      </div>
      <ErrorBanner error={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="staff-name" label={t('console.staff.fullName')} error={fieldError('fullName')}>
          <input
            id="staff-name"
            autoComplete="off"
            maxLength={255}
            value={draft.fullName}
            onChange={(event) =>
              setDraft((current) => ({ ...current, fullName: event.target.value }))
            }
            placeholder={t('console.staff.fullNamePlaceholder')}
            aria-invalid={fieldErrors.fullName !== undefined}
            className={inputClassName}
          />
        </Field>
        <Field
          id="staff-phone"
          label={t('console.staff.phone')}
          hint={t('console.staff.phoneHint')}
          error={fieldError('phone')}
        >
          <input
            id="staff-phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={draft.phone}
            onChange={(event) => setDraft((current) => ({ ...current, phone: event.target.value }))}
            aria-invalid={fieldErrors.phone !== undefined}
            className={inputClassName}
          />
        </Field>
      </div>
      <fieldset>
        <legend className="text-sm font-medium text-ink">{t('console.staff.role')}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {STAFF_ROLES.map((role) => (
            <label
              key={role}
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 py-2.5 text-sm font-semibold transition ${
                draft.role === role
                  ? 'border-brand-600 bg-brand-50 text-brand-900'
                  : 'border-line bg-white text-ink hover:bg-brand-50'
              }`}
            >
              <input
                type="radio"
                name="staff-role"
                value={role}
                checked={draft.role === role}
                onChange={() => setDraft((current) => ({ ...current, role }))}
                className="sr-only"
              />
              {t(`console.roles.${role}`)}
            </label>
          ))}
        </div>
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t(`console.staff.roleHelp.${draft.role}`)}
        </p>
        {fieldError('role') ? (
          <p role="alert" className="mt-1 text-xs font-medium text-danger-700">
            {fieldError('role')}
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {t(busy ? 'console.staff.creating' : 'console.staff.create')}
        </button>
        <button
          type="button"
          className={secondaryButtonClassName}
          disabled={busy}
          onClick={onCancel}
        >
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

/**
 * Inline confirm (the offers-deactivate shape, hardened): initial
 * focus lands on Cancel, Esc cancels, and the consequence text is
 * part of the labelled region — keyboard-safe without a modal.
 */
function ConfirmPanel({
  title,
  help,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  help: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useDialogFocus(cancelRef);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div
      role="alertdialog"
      aria-label={title}
      onKeyDown={onKeyDown}
      className="mt-3 rounded-[14px] border border-line bg-brand-cream p-4"
    >
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">{help}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          className={
            danger
              ? 'inline-flex min-h-11 items-center justify-center rounded-lg bg-danger-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-danger-700 disabled:opacity-60'
              : 'inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60'
          }
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          ref={cancelRef}
          disabled={busy}
          onClick={onCancel}
          className={secondaryButtonClassName}
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

type ConfirmState = { kind: 'role' | 'remove'; userId: string } | null;

export function Staff() {
  const { locale, t } = useI18n();
  const fmt = useMoneyFormatters();
  const { membership } = useSession();
  const { store, panel } = useStoreSection('staff');
  const [members, setMembers] = useState<StaffMember[] | null>(null);
  const [loadError, setLoadError] = useState<RenderedApiError | null>(null);
  const [actionError, setActionError] = useState<RenderedApiError | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<StaffMember | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [busy, setBusy] = useState(false);

  const canManage = canManageStaff(membership);
  const storeId = store?.id ?? null;

  const reload = useCallback(async () => {
    if (storeId === null) return;
    setLoadError(null);
    try {
      const list = await getApiClient().operations.listStoreStaff({ path: { id: storeId } });
      setMembers(sortStaff(list));
    } catch (caught) {
      setLoadError(renderApiError(caught, locale));
    }
  }, [storeId, locale]);

  useEffect(() => {
    setMembers(null);
    setCreated(null);
    setConfirm(null);
    setAdding(false);
    void reload();
  }, [reload]);

  if (panel !== null || store === null) return panel;

  const counts = members === null ? null : staffCounts(members);

  const submitStaff = async (draft: StaffDraft) => {
    const member = await getApiClient().operations.addStoreStaff({
      path: { id: store.id },
      body: buildCreateStaffBody(draft),
    });
    setAdding(false);
    setSavedMessage(null);
    setCreated(member);
    await reload();
  };

  const changeRole = async (member: StaffMember, role: StaffRole) => {
    setBusy(true);
    setActionError(null);
    try {
      await getApiClient().operations.updateStoreStaff({
        path: { id: store.id, userId: member.userId },
        body: { role },
      });
      setConfirm(null);
      setSavedMessage(
        t('console.staff.savedRole', {
          name: member.fullName,
          role: t(`console.roles.${role}`),
        }),
      );
      await reload();
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (member: StaffMember) => {
    setBusy(true);
    setActionError(null);
    try {
      await getApiClient().operations.removeStoreStaff({
        path: { id: store.id, userId: member.userId },
      });
      setConfirm(null);
      setSavedMessage(t('console.staff.savedRemoved', { name: member.fullName }));
      await reload();
    } catch (caught) {
      setActionError(renderApiError(caught, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="console-eyebrow">{t('console.navGroups.people')}</p>
          <h1 className="console-page-title">{t('console.staff.title')}</h1>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <MetaChip>{pickLocalized(locale, store.nameEn, store.nameNe)}</MetaChip>
            {counts !== null && counts.total > 0 ? (
              <MetaChip tone="ok">
                {t('console.staff.summary', {
                  total: fmt.digits(String(counts.total)),
                  managers: fmt.digits(String(counts.managers)),
                  staff: fmt.digits(String(counts.staff)),
                })}
              </MetaChip>
            ) : null}
          </div>
        </div>
        {canManage && !adding ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-900 px-4 py-2.5 font-bold text-white transition hover:bg-brand-700"
            onClick={() => {
              setSavedMessage(null);
              setCreated(null);
              setAdding(true);
            }}
          >
            {t('console.staff.addStaff')}
          </button>
        ) : null}
      </header>

      {!canManage ? (
        <p className="rounded-[14px] border border-line bg-brand-cream px-4 py-3 text-sm text-ink-muted">
          {t('console.staff.readOnlyNotice')}
        </p>
      ) : null}
      <SavedNote show={savedMessage !== null} message={savedMessage ?? ''} />
      <ErrorState error={loadError} onRetry={() => void reload()} />
      <ErrorBanner error={actionError} />

      {created !== null ? (
        <CreatedGuidance member={created} onDismiss={() => setCreated(null)} />
      ) : null}

      {adding ? (
        <StaffForm
          existing={members ?? []}
          onSubmit={submitStaff}
          onCancel={() => setAdding(false)}
        />
      ) : null}

      {members === null ? (
        loadError === null ? (
          <p role="status" className="text-sm text-ink-muted">
            {t('console.staff.loading')}
          </p>
        ) : null
      ) : members.length === 0 ? (
        <p className="rounded-[18px] border border-dashed border-line bg-surface px-5 py-8 text-center text-sm text-ink-muted">
          {t('console.staff.empty')}
        </p>
      ) : (
        <ul className="space-y-3">
          {members.map((member) => {
            const targetRole = otherStaffRole(member.role);
            const confirming =
              confirm !== null && confirm.userId === member.userId ? confirm.kind : null;
            return (
              <li
                key={member.userId}
                className="rounded-[18px] border border-line bg-surface shadow-card p-4"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="min-w-0 break-words font-bold">{member.fullName}</span>
                  <StatusBadge tone={member.role === 'manager' ? 'ok' : 'muted'}>
                    {t(`console.roles.${member.role}`)}
                  </StatusBadge>
                  <StatusBadge tone={staffStatusTone(member.userStatus)}>
                    {t(`console.staff.status.${member.userStatus}`)}
                  </StatusBadge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <MetaChip>{fmt.digits(member.phone)}</MetaChip>
                  <MetaChip>
                    {t('console.staff.addedOn', { date: fmt.timestamp(member.createdAt) })}
                  </MetaChip>
                </div>
                {canManage ? (
                  confirming === 'role' ? (
                    <ConfirmPanel
                      title={t('console.staff.confirmRoleTitle', {
                        name: member.fullName,
                        role: t(`console.roles.${targetRole}`),
                      })}
                      help={t(
                        targetRole === 'manager'
                          ? 'console.staff.confirmRoleHelpManager'
                          : 'console.staff.confirmRoleHelpStaff',
                      )}
                      confirmLabel={t(
                        targetRole === 'manager'
                          ? 'console.staff.makeManager'
                          : 'console.staff.makeStaff',
                      )}
                      busy={busy}
                      onConfirm={() => void changeRole(member, targetRole)}
                      onCancel={() => setConfirm(null)}
                    />
                  ) : confirming === 'remove' ? (
                    <ConfirmPanel
                      title={t('console.staff.confirmRemoveTitle', { name: member.fullName })}
                      help={t('console.staff.confirmRemoveHelp')}
                      confirmLabel={t('console.staff.remove')}
                      danger
                      busy={busy}
                      onConfirm={() => void removeMember(member)}
                      onCancel={() => setConfirm(null)}
                    />
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={secondaryButtonClassName}
                        disabled={busy}
                        onClick={() => {
                          setSavedMessage(null);
                          setConfirm({ kind: 'role', userId: member.userId });
                        }}
                      >
                        {t(
                          targetRole === 'manager'
                            ? 'console.staff.makeManager'
                            : 'console.staff.makeStaff',
                        )}
                      </button>
                      <button
                        type="button"
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-danger-600/40 bg-white px-3 py-2 text-sm font-semibold text-danger-700 transition hover:bg-danger-50 disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={busy}
                        onClick={() => {
                          setSavedMessage(null);
                          setConfirm({ kind: 'remove', userId: member.userId });
                        }}
                      >
                        {t('console.staff.remove')}
                      </button>
                    </div>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <section className="rounded-[18px] border border-line bg-surface shadow-card p-5">
        <h2 className="text-lg font-bold">{t('console.staff.firstLoginTitle')}</h2>
        <FirstLoginSteps phone="98XXXXXXXX" />
        <p className="mt-2 max-w-prose text-sm text-ink-muted">
          {t('console.staff.firstLoginNote')}
        </p>
      </section>
    </div>
  );
}
