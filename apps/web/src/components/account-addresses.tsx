'use client';

import { localizeDigits } from '@etarkari/shared/i18n';
import { useCallback, useEffect, useState } from 'react';
import { ADDRESS_LIMIT, canAddAddress, sortAddresses, upsertAddress } from '../lib/account';
import { getApiClient } from '../lib/api';
import { addressSummary, type Address } from '../lib/checkout';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { formatCount } from '../lib/orders';
import { AccountShell, accountCardClass } from './account-shell';
import { AddressForm } from './address-form';
import {
  EmptyState,
  SectionError,
  primaryButtonClass,
  secondaryButtonClass,
} from './discovery-states';
import { useI18n } from './i18n-provider';
import { useToast } from './toast-provider';

/**
 * Addresses CRUD + default (T8.07, API T2.15): list (default
 * first, as the API orders it), add/edit through the checkout
 * address form (pin presets/manual/geolocation included),
 * make-default, and delete with inline confirm. Deleting or
 * un-defaulting can promote another address server-side, so
 * those paths refetch rather than guessing the promotion.
 */
export function AddressCard({
  address,
  onEdit,
  onMakeDefault,
  onDelete,
  busy,
}: {
  address: Address;
  onEdit: (address: Address) => void;
  onMakeDefault: (address: Address) => void;
  onDelete: (address: Address) => void;
  busy: boolean;
}) {
  const { locale, t } = useI18n();
  const name = address.label?.trim() ? address.label : t('web.account.addresses.unnamed');
  return (
    <li className={accountCardClass}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-brand-900">{name}</h2>
        {address.isDefault ? (
          <span className="rounded-full bg-brand-100 px-2.5 py-1 text-xs font-semibold text-brand-900">
            {t('web.account.addresses.defaultBadge')}
          </span>
        ) : null}
      </div>
      <p className="mt-2 text-ink">{addressSummary(address)}</p>
      {address.landmark !== null ? (
        <p className="mt-1 text-sm text-ink-muted">{address.landmark}</p>
      ) : null}
      {address.recipientName !== null || address.recipientPhone !== null ? (
        <p className="mt-1 text-sm text-ink-muted">
          {t('web.account.addresses.recipient')}
          {': '}
          {[address.recipientName, address.recipientPhone]
            .filter((part): part is string => part !== null && part !== '')
            .map((part) => localizeDigits(part, locale === 'ne'))
            .join(' · ')}
        </p>
      ) : null}
      <p className="mt-1 text-sm text-ink-muted">
        {t('web.account.addresses.pin', {
          lat: localizeDigits(address.latitude.toFixed(5), locale === 'ne'),
          lng: localizeDigits(address.longitude.toFixed(5), locale === 'ne'),
        })}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          aria-label={t('web.account.addresses.editNamed', { name })}
          onClick={() => onEdit(address)}
          className={secondaryButtonClass}
        >
          {t('common.edit')}
        </button>
        {!address.isDefault ? (
          <button
            type="button"
            disabled={busy}
            aria-label={t('web.account.addresses.makeDefaultNamed', { name })}
            onClick={() => onMakeDefault(address)}
            className={secondaryButtonClass}
          >
            {t('web.account.addresses.makeDefault')}
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          aria-label={t('web.account.addresses.deleteNamed', { name })}
          onClick={() => onDelete(address)}
          className="rounded-lg border border-danger-600 bg-surface px-4 py-2 font-medium text-danger-700 hover:bg-danger-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-600 disabled:opacity-60"
        >
          {t('common.delete')}
        </button>
      </div>
    </li>
  );
}

export function AccountAddresses() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Address | null>(null);
  const [deleting, setDeleting] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setAddresses(sortAddresses(await getApiClient().operations.listAddresses()));
      setError(null);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    void load();
  }, [load]);

  const makeDefault = async (address: Address) => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await getApiClient().operations.updateAddress({
        path: { id: address.id },
        body: { isDefault: true },
      });
      setAddresses((current) => (current === null ? current : upsertAddress(current, updated)));
      toast.push(t('web.account.addresses.defaultSet'), 'success');
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (deleting === null || busy) return;
    setBusy(true);
    try {
      await getApiClient().operations.deleteAddress({ path: { id: deleting.id } });
      setDeleting(null);
      toast.push(t('web.account.addresses.deleted'), 'success');
      // Deleting the default promotes another address server-side.
      await load();
    } catch (caught) {
      toast.pushError(caught);
    } finally {
      setBusy(false);
    }
  };

  const onSaved = (address: Address, wasEditing: boolean) => {
    setAdding(false);
    setEditing(null);
    if (wasEditing && !address.isDefault) {
      // Un-defaulting promotes another address; refetch the truth.
      void load();
      return;
    }
    setAddresses((current) => (current === null ? [address] : upsertAddress(current, address)));
  };

  return (
    <AccountShell
      title={t('web.account.addresses.title')}
      description={t('web.account.addresses.description')}
    >
      {addresses === null && error === null ? (
        <p role="status" className="text-ink-muted">
          {t('common.loading')}
        </p>
      ) : error !== null && addresses === null ? (
        <SectionError
          title={t('web.account.addresses.errorTitle')}
          error={error}
          onRetry={() => void load()}
        />
      ) : addresses !== null ? (
        <>
          <p className="text-sm text-ink-muted">
            {t('web.account.addresses.limitHint', { count: formatCount(ADDRESS_LIMIT, locale) })}
          </p>

          {deleting !== null ? (
            <div
              role="alertdialog"
              aria-labelledby="address-delete-title"
              aria-describedby="address-delete-description"
              className="mt-4 rounded-xl border border-danger-600 bg-danger-50 p-5"
            >
              <h2 id="address-delete-title" className="font-semibold text-danger-700">
                {t('web.account.addresses.deleteConfirmTitle')}
              </h2>
              <p id="address-delete-description" className="mt-1 text-sm text-ink">
                {t('web.account.addresses.deleteConfirmDescription', {
                  name: deleting.label?.trim()
                    ? deleting.label
                    : t('web.account.addresses.unnamed'),
                })}
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmDelete()}
                  className="rounded-lg bg-danger-600 px-4 py-2 font-medium text-white hover:bg-danger-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-600 disabled:opacity-60"
                >
                  {busy
                    ? t('web.account.addresses.deleting')
                    : t('web.account.addresses.deleteYes')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDeleting(null)}
                  className={secondaryButtonClass}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : null}

          {editing !== null ? (
            <div className={`${accountCardClass} mt-4`}>
              <h2 className="mb-4 text-lg font-semibold text-brand-900">
                {t('web.account.addresses.edit')}
              </h2>
              <AddressForm
                key={editing.id}
                initial={editing}
                idPrefix="edit-address"
                onCancel={() => setEditing(null)}
                onSaved={(address) => onSaved(address, true)}
              />
            </div>
          ) : adding ? (
            <div className={`${accountCardClass} mt-4`}>
              <h2 className="mb-4 text-lg font-semibold text-brand-900">
                {t('web.checkout.newAddressTitle')}
              </h2>
              <AddressForm
                idPrefix="new-address"
                onCancel={() => setAdding(false)}
                onSaved={(address) => onSaved(address, false)}
              />
            </div>
          ) : (
            <div className="mt-4">
              {canAddAddress(addresses) ? (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className={primaryButtonClass}
                >
                  {t('web.account.addresses.add')}
                </button>
              ) : (
                <p role="status" className="text-sm font-medium text-ink">
                  {t('web.account.addresses.limitReached')}
                </p>
              )}
            </div>
          )}

          {addresses.length === 0 && !adding ? (
            <div className="mt-6">
              <EmptyState
                title={t('web.account.addresses.emptyTitle')}
                description={t('web.account.addresses.emptyDescription')}
              />
            </div>
          ) : (
            <ul className="mt-6 space-y-4">
              {addresses.map((address) => (
                <AddressCard
                  key={address.id}
                  address={address}
                  busy={busy}
                  onEdit={(target) => {
                    setAdding(false);
                    setDeleting(null);
                    setEditing(target);
                  }}
                  onMakeDefault={(target) => void makeDefault(target)}
                  onDelete={(target) => setDeleting(target)}
                />
              ))}
            </ul>
          )}
        </>
      ) : null}
    </AccountShell>
  );
}
