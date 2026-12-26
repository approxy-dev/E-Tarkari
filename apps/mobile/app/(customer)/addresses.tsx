import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../src/components/text';
import { GuestPrompt } from '../../src/components/guest-prompt';
import { SavedDataNote } from '../../src/components/offline-banner';
import { AddressCard } from '../../src/components/account-ui';
import { AddressForm, Card, CardTitle } from '../../src/components/checkout-ui';
import { EmptyState, ErrorState, LoadingState, Notice } from '../../src/components/discovery-ui';
import { PrimaryButton, SecondaryButton } from '../../src/components/ui';
import { ADDRESS_LIMIT, canAddAddress, sortAddresses, upsertAddress } from '../../src/lib/account';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import {
  addressFormValues,
  emptyAddressForm,
  judgeAddressForm,
  type Address,
  type AddressFormValues,
} from '../../src/lib/checkout';
import { useCustomer } from '../../src/lib/customer-provider';
import { renderApiError, type RenderedApiError } from '../../src/lib/errors';
import { readCache } from '../../src/lib/offline';
import { formatCount } from '../../src/lib/orders';
import { CONTENT_MAX_WIDTH, theme } from '../../src/lib/theme';

/**
 * Address book (T10.05, API T2.15): list (default first, as the
 * API orders it), add/edit through the checkout address form
 * (pin from the chosen delivery location, a city preset, or
 * typed coordinates — never invented), make-default, and delete
 * with inline confirm. Deleting or un-defaulting can promote
 * another address server-side, so those paths refetch rather
 * than guessing the promotion. Mobile counterpart of web
 * T8.07's addresses page; validation is T10.04's
 * `judgeAddressForm`, reused unchanged.
 */
export default function AddressesScreen() {
  const { t, locale, sessionStatus } = useApp();
  const { location } = useCustomer();
  const [addresses, setAddresses] = useState<Address[] | null>(
    () => readCache.get<Address[]>('addresses')?.data ?? null,
  );
  const [savedAtMs, setSavedAtMs] = useState<number | undefined>(
    () => readCache.get('addresses')?.storedAtMs,
  );
  const [error, setError] = useState<RenderedApiError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [form, setForm] = useState<{ editingId: string | null; values: AddressFormValues } | null>(
    null,
  );
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Address | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      // listAddresses answers the bare array (AddressListResponse).
      const sorted = sortAddresses(await getApiClient().operations.listAddresses());
      setAddresses(sorted);
      setSavedAtMs(undefined);
      readCache.set('addresses', sorted);
      setError(null);
    } catch (caught) {
      setError(renderApiError(caught, locale));
    }
  }, [locale]);

  useEffect(() => {
    if (sessionStatus === 'signed-in') void load();
  }, [load, sessionStatus]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const save = async () => {
    if (form === null || busy) return;
    const judgement = judgeAddressForm(form.values);
    if (judgement.body === null) {
      const errors: Record<string, string> = {};
      for (const field of judgement.errors) {
        errors[field] =
          field === 'addressText'
            ? t('web.checkout.addressRequired')
            : field === 'recipientPhone'
              ? t('web.checkout.phoneInvalid')
              : field === 'wardNo'
                ? t('web.checkout.wardInvalid')
                : t('web.checkout.invalidPin');
      }
      setFormErrors(errors);
      return;
    }
    setBusy(true);
    setFormErrors({});
    try {
      const saved =
        form.editingId === null
          ? await getApiClient().operations.createAddress({ body: judgement.body })
          : await getApiClient().operations.updateAddress({
              path: { id: form.editingId },
              body: judgement.body,
            });
      const wasEditing = form.editingId !== null;
      setForm(null);
      setNotice({
        message: wasEditing ? t('web.account.addresses.updated') : t('mobile.addressAdded'),
        isError: false,
      });
      if (wasEditing && !saved.isDefault) {
        // Un-defaulting promotes another address; refetch the truth.
        await load();
      } else {
        setAddresses((current) => (current === null ? [saved] : upsertAddress(current, saved)));
      }
    } catch (caught) {
      setNotice({ message: renderApiError(caught, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  const makeDefault = async (address: Address) => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await getApiClient().operations.updateAddress({
        path: { id: address.id },
        body: { isDefault: true },
      });
      setAddresses((current) => (current === null ? current : upsertAddress(current, updated)));
      setNotice({ message: t('web.account.addresses.defaultSet'), isError: false });
    } catch (caught) {
      setNotice({ message: renderApiError(caught, locale).message, isError: true });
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
      setNotice({ message: t('web.account.addresses.deleted'), isError: false });
      // Deleting the default promotes another address server-side.
      await load();
    } catch (caught) {
      setNotice({ message: renderApiError(caught, locale).message, isError: true });
    } finally {
      setBusy(false);
    }
  };

  if (sessionStatus === 'signed-out') return <GuestPrompt />;
  if (addresses === null && error === null) {
    return (
      <View style={styles.screen}>
        <LoadingState />
      </View>
    );
  }
  if (addresses === null && error !== null) {
    return (
      <View style={styles.screen}>
        <ErrorState
          title={t('web.account.addresses.errorTitle')}
          error={error}
          onRetry={() => void load()}
        />
      </View>
    );
  }
  if (addresses === null) return null;

  const deletingName =
    deleting !== null && deleting.label !== null && deleting.label.trim() !== ''
      ? deleting.label
      : t('web.account.addresses.unnamed');

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void refresh()}
          tintColor={theme.primary}
        />
      }
    >
      <Text style={styles.title} accessibilityRole="header">
        {t('web.account.addresses.title')}
      </Text>
      <Text style={styles.subtitle}>{t('web.account.addresses.description')}</Text>
      <Text style={styles.hint}>
        {t('web.account.addresses.limitHint', { count: formatCount(ADDRESS_LIMIT, locale) })}
      </Text>
      {savedAtMs !== undefined ? <SavedDataNote savedAtMs={savedAtMs} /> : null}
      <Notice notice={notice} />

      {deleting !== null ? (
        <View style={styles.deleteConfirm} accessibilityRole="alert">
          <Text style={styles.deleteTitle} accessibilityRole="header">
            {t('web.account.addresses.deleteConfirmTitle')}
          </Text>
          <Text style={styles.cardLine}>
            {t('web.account.addresses.deleteConfirmDescription', { name: deletingName })}
          </Text>
          <PrimaryButton
            label={
              busy ? t('web.account.addresses.deleting') : t('web.account.addresses.deleteYes')
            }
            onPress={() => void confirmDelete()}
            busy={busy}
          />
          <SecondaryButton
            label={t('common.cancel')}
            disabled={busy}
            onPress={() => setDeleting(null)}
          />
        </View>
      ) : null}

      {form !== null ? (
        <Card>
          <CardTitle
            title={
              form.editingId === null
                ? t('web.checkout.newAddressTitle')
                : t('web.account.addresses.edit')
            }
          />
          <AddressForm
            values={form.values}
            onChange={(values) => setForm({ ...form, values })}
            errors={formErrors}
            deliveryPin={
              location === null
                ? null
                : { latitude: location.latitude, longitude: location.longitude }
            }
            saving={busy}
            saveLabel={t('common.save')}
            onSave={() => void save()}
            onCancel={() => {
              setForm(null);
              setFormErrors({});
            }}
          />
        </Card>
      ) : canAddAddress(addresses) ? (
        <PrimaryButton
          label={t('web.account.addresses.add')}
          onPress={() => {
            setDeleting(null);
            setForm({ editingId: null, values: emptyAddressForm });
          }}
        />
      ) : (
        <Text style={styles.cardLine}>{t('web.account.addresses.limitReached')}</Text>
      )}

      {addresses.length === 0 && form === null ? (
        <EmptyState
          title={t('web.account.addresses.emptyTitle')}
          body={t('web.account.addresses.emptyDescription')}
        />
      ) : (
        addresses.map((address) => (
          <AddressCard
            key={address.id}
            address={address}
            busy={busy}
            onEdit={(target) => {
              setDeleting(null);
              setFormErrors({});
              setForm({ editingId: target.id, values: addressFormValues(target) });
            }}
            onMakeDefault={(target) => void makeDefault(target)}
            onDelete={(target) => {
              setForm(null);
              setDeleting(target);
            }}
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.ink },
  deleteConfirm: {
    backgroundColor: '#FDECEA',
    borderColor: theme.danger,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  deleteTitle: { fontSize: 18, fontWeight: '700', color: theme.danger },
});
