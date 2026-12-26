import { localizeDigits } from '@etarkari/shared/i18n';
import { useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';
import { Text } from './text';
import { apiBaseUrl, getAccessToken, getApiClient, uploadTimeoutSignal } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { formatCardMoney, formatPercent } from '../lib/discovery';
import { renderApiError } from '../lib/errors';
import { CITY_PRESETS, parseManualPin } from '../lib/location';
import type { PickedPhoto } from '../lib/photo-picker';
import {
  availabilityAction,
  conflictFieldForCode,
  documentChecklist,
  emptyRiderForm,
  formFieldForServerField,
  judgeCreateRiderForm,
  judgeEditRiderForm,
  judgeRiderDocument,
  kathmanduDate,
  maskedDisplay,
  onlineBody,
  riderFormFromProfile,
  riderGate,
  vehicleDisplay,
  RIDER_VEHICLE_TYPES,
  type RiderDocType,
  type RiderFormErrors,
  type RiderFormField,
  type RiderFormValues,
  type CreateRiderBody,
  type UpdateRiderBody,
  type RiderProfile,
} from '../lib/rider';
import {
  uploadRiderDocumentWith,
  type DocumentUploadStage,
  type UploadableDocument,
} from '../lib/rider-document-upload';
import { useRiderOps } from '../lib/rider-ops-provider';
import { useRider } from '../lib/rider-provider';
import { cardShadow, theme, TOUCH_TARGET } from '../lib/theme';
import { Card, CardTitle, TextField } from './checkout-ui';
import { Badge, Chip, Notice } from './discovery-ui';
import {
  AccentButton,
  BrandMark,
  InfoBanner,
  OnlinePill,
  PrimaryButton,
  SecondaryButton,
} from './ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Rider building blocks (T10.06): the onboarding/edit form, the
 * document checklist with staged capture/upload, the KYC status
 * card, the masked profile summary and the online toggle.
 * Brand palette, ≥48dp targets, a11y labels/roles/state on every
 * control; identity numbers are entry-only (cleared on submit,
 * shown masked thereafter), document URLs never exist here, and
 * precise coordinates are never printed back or logged.
 */

type NoticeState = { message: string; isError: boolean } | null;

function formErrorMessage(
  t: ReturnType<typeof useApp>['t'],
  key: NonNullable<RiderFormErrors[RiderFormField]>,
): string {
  return t(`mobile.rider${key.charAt(0).toUpperCase()}${key.slice(1)}`);
}

// ---- pin picker (home pin + online manual pin) ---------------------------------------

export function PinPicker({
  latitude,
  longitude,
  onChange,
  error,
}: {
  latitude: string;
  longitude: string;
  onChange: (latitude: string, longitude: string) => void;
  error?: string;
}) {
  const { t } = useApp();
  const { locationProvider } = useRider();
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);

  const useGps = async () => {
    setLocating(true);
    setNotice(null);
    try {
      const permission = await locationProvider.requestPermission();
      if (permission === 'unavailable') {
        setNotice({ message: t('mobile.gpsUnavailable'), isError: true });
        return;
      }
      if (permission !== 'granted') {
        setNotice({ message: t('web.location.denied'), isError: true });
        return;
      }
      const outcome = await locationProvider.currentPosition();
      switch (outcome.kind) {
        case 'available':
          onChange(String(outcome.latitude), String(outcome.longitude));
          return;
        case 'permission-denied':
          setNotice({ message: t('web.location.denied'), isError: true });
          return;
        case 'timeout':
          setNotice({ message: t('web.location.timeout'), isError: true });
          return;
        case 'outside-nepal':
          setNotice({ message: t('web.location.outsideNepal'), isError: true });
          return;
        case 'unavailable':
          setNotice({
            message:
              outcome.reason === 'module-missing'
                ? t('mobile.gpsUnavailable')
                : t('web.location.unavailable'),
            isError: true,
          });
          return;
      }
    } finally {
      setLocating(false);
    }
  };

  const pinSet = latitude.trim() !== '' && longitude.trim() !== '';

  return (
    <View style={styles.block}>
      <SecondaryButton
        label={locating ? t('web.location.locating') : t('web.location.useMyLocation')}
        onPress={() => void useGps()}
        busy={locating}
      />
      <Notice notice={notice} />
      <Text style={styles.hint}>{t('mobile.cityPresets')}</Text>
      <View style={styles.chipRow}>
        {CITY_PRESETS.map((preset) => {
          const name = t(`console.store.cities.${preset.id}`);
          const selected =
            latitude === String(preset.latitude) && longitude === String(preset.longitude);
          return (
            <Chip
              key={preset.id}
              label={name}
              selected={selected}
              onPress={() => onChange(String(preset.latitude), String(preset.longitude))}
            />
          );
        })}
      </View>
      <View style={styles.pinRow}>
        <View style={styles.pinField}>
          <TextField
            label={t('web.location.latitude')}
            value={latitude}
            onChangeText={(value) => onChange(value, longitude)}
            placeholder={t('web.location.latitudePlaceholder')}
            keyboardType="decimal-pad"
            autoCapitalize="none"
          />
        </View>
        <View style={styles.pinField}>
          <TextField
            label={t('web.location.longitude')}
            value={longitude}
            onChangeText={(value) => onChange(latitude, value)}
            placeholder={t('web.location.longitudePlaceholder')}
            keyboardType="decimal-pad"
            autoCapitalize="none"
          />
        </View>
      </View>
      <Text style={styles.hint}>{t('mobile.coordinatesHint')}</Text>
      {pinSet ? <Text style={styles.hint}>{t('web.location.currentLocation')}</Text> : null}
      {error !== undefined ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

// ---- onboarding / edit form -------------------------------------------------------------

export function RiderOnboardingForm({
  profile,
  onSaved,
}: {
  /** Null = first onboarding; a profile = edit/resubmit. */
  profile: RiderProfile | null;
  onSaved?: (profile: RiderProfile) => void;
}) {
  const { t, locale, user } = useApp();
  const { applyProfile, refresh } = useRider();
  const [values, setValues] = useState<RiderFormValues>(() =>
    profile === null ? emptyRiderForm() : riderFormFromProfile(profile),
  );
  const [errors, setErrors] = useState<Partial<Record<RiderFormField, string>>>({});
  const [notice, setNotice] = useState<NoticeState>(null);
  const [saving, setSaving] = useState(false);

  const set = (patch: Partial<RiderFormValues>) =>
    setValues((current) => ({ ...current, ...patch }));

  const submit = async () => {
    const today = kathmanduDate(new Date());
    const judgement =
      profile === null
        ? judgeCreateRiderForm(values, today)
        : judgeEditRiderForm(values, profile, today);
    if (!judgement.ok || judgement.body === null) {
      const mapped: Partial<Record<RiderFormField, string>> = {};
      for (const [field, key] of Object.entries(judgement.errors)) {
        if (key !== undefined) mapped[field as RiderFormField] = formErrorMessage(t, key);
      }
      setErrors(mapped);
      setNotice(
        profile !== null && Object.keys(judgement.errors).length === 0
          ? { message: t('mobile.riderNoChanges'), isError: false }
          : null,
      );
      return;
    }
    setErrors({});
    setNotice(null);
    setSaving(true);
    try {
      const saved =
        profile === null
          ? await getApiClient().operations.onboardRider({
              body: judgement.body as CreateRiderBody,
            })
          : await getApiClient().operations.updateMyRiderProfile({
              body: judgement.body as UpdateRiderBody,
            });
      applyProfile(saved);
      // Identity numbers are entry-only: clear them from state the
      // moment they are accepted; the masked forms take over.
      setValues(riderFormFromProfile(saved));
      setNotice({ message: t('mobile.riderSavedPending'), isError: false });
      onSaved?.(saved);
    } catch (error) {
      const rendered = renderApiError(error, locale);
      if (rendered.code === 'RIDER_ALREADY_ONBOARDED') {
        // The profile exists (another session created it): show the
        // real status instead of a dead-end conflict.
        await refresh().catch(() => undefined);
        setNotice({ message: t('mobile.riderAlreadyOnboarded'), isError: false });
        return;
      }
      const fieldErrors: Partial<Record<RiderFormField, string>> = {};
      const conflictField = conflictFieldForCode(rendered.code);
      if (conflictField !== null) fieldErrors[conflictField] = rendered.message;
      for (const field of rendered.fields) {
        const formField = formFieldForServerField(field.field);
        if (formField !== null && fieldErrors[formField] === undefined) {
          fieldErrors[formField] = t('mobile.riderFieldInvalid');
        }
      }
      setErrors(fieldErrors);
      setNotice({ message: rendered.message, isError: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardTitle
        title={profile === null ? t('mobile.riderOnboardingTitle') : t('mobile.riderEditTitle')}
      />
      <Text style={styles.cardLine}>
        {profile === null ? t('mobile.riderOnboardingIntro') : t('mobile.riderEditIntro')}
      </Text>
      {user !== null ? (
        <Text style={styles.cardLine}>
          {t('mobile.signedInAs', { name: user.fullName })} · {user.phone}
        </Text>
      ) : null}
      {profile !== null && profile.kycStatus !== 'pending' ? (
        <InfoBanner message={t('mobile.riderResubmitWarning')} />
      ) : null}
      <Notice notice={notice} />

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('mobile.riderPersonalTitle')}
      </Text>
      <TextField
        label={t('mobile.riderAddressLabel')}
        value={values.addressText}
        onChangeText={(addressText) => set({ addressText })}
        placeholder={t('mobile.riderAddressPlaceholder')}
        error={errors.addressText}
        multiline
        maxLength={500}
      />
      <Text style={styles.fieldLabel}>{t('mobile.riderHomePinTitle')}</Text>
      <Text style={styles.hint}>{t('mobile.riderHomePinHint')}</Text>
      <PinPicker
        latitude={values.latitude}
        longitude={values.longitude}
        onChange={(latitude, longitude) => set({ latitude, longitude })}
        error={errors.pin}
      />

      <TextField
        label={t('mobile.riderCitizenshipLabel')}
        value={values.citizenshipNumber}
        onChangeText={(citizenshipNumber) => set({ citizenshipNumber })}
        error={errors.citizenshipNumber}
        autoCapitalize="characters"
        maxLength={40}
      />
      <Text style={styles.hint}>
        {profile !== null
          ? t('mobile.riderCurrentMasked', {
              masked: maskedDisplay(profile.citizenshipNumberMasked, locale),
            })
          : t('mobile.riderCitizenshipHint')}
      </Text>
      <TextField
        label={t('mobile.riderLicenseLabel')}
        value={values.licenseNumber}
        onChangeText={(licenseNumber) => set({ licenseNumber })}
        error={errors.licenseNumber}
        autoCapitalize="characters"
        maxLength={40}
      />
      <Text style={styles.hint}>
        {profile !== null
          ? t('mobile.riderCurrentMasked', {
              masked: maskedDisplay(profile.licenseNumberMasked, locale),
            })
          : t('mobile.riderLicenseHint')}
      </Text>
      <TextField
        label={t('mobile.riderLicenseExpiryLabel')}
        value={values.licenseExpiry}
        onChangeText={(licenseExpiry) => set({ licenseExpiry })}
        placeholder={t('mobile.riderLicenseExpiryPlaceholder')}
        error={errors.licenseExpiry}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        maxLength={10}
      />
      <Text style={styles.hint}>{t('mobile.riderLicenseExpiryHint')}</Text>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('mobile.riderVehicleTitle')}
      </Text>
      <Text style={styles.fieldLabel}>{t('mobile.riderVehicleTypeLabel')}</Text>
      <View style={styles.chipRow}>
        {RIDER_VEHICLE_TYPES.map((vehicleType) => (
          <Chip
            key={vehicleType}
            label={t(`console.admin.kyc.vehicleType.${vehicleType}`)}
            selected={values.vehicleType === vehicleType}
            onPress={() => set({ vehicleType })}
          />
        ))}
      </View>
      <TextField
        label={t('mobile.riderVehicleNumberLabel')}
        value={values.vehicleNumber}
        onChangeText={(vehicleNumber) => set({ vehicleNumber })}
        placeholder={t('mobile.riderVehicleNumberPlaceholder')}
        error={errors.vehicleNumber}
        autoCapitalize="characters"
        maxLength={40}
      />
      <Text style={styles.hint}>
        {values.vehicleType === 'bicycle'
          ? t('mobile.riderBicycleNumberHint')
          : t('mobile.riderVehicleNumberHint')}
      </Text>

      <PrimaryButton
        label={
          saving
            ? profile === null
              ? t('mobile.riderSubmitting')
              : t('mobile.riderSaving')
            : profile === null
              ? t('mobile.riderSubmitApplication')
              : t('mobile.riderSaveChanges')
        }
        onPress={() => void submit()}
        busy={saving}
      />
    </Card>
  );
}

// ---- documents ---------------------------------------------------------------------------

function uploadDocument(
  docType: RiderDocType,
  document: UploadableDocument,
  onStage: (stage: DocumentUploadStage) => void,
) {
  return uploadRiderDocumentWith(docType, document, {
    createUpload: (body) => getApiClient().operations.createUpload({ body }),
    confirmUpload: (uploadId) =>
      getApiClient().operations.confirmUpload({ path: { id: uploadId } }),
    attachDocument: (type, uploadId) =>
      getApiClient().operations.attachRiderDocument({
        path: { docType: type },
        body: { uploadId },
      }),
    putBytes: async ({ url, headers, photoUri }) => {
      const bytes = await fetch(photoUri).then((response) => response.blob());
      const put = await fetch(url, {
        method: 'PUT',
        headers,
        body: bytes,
        signal: uploadTimeoutSignal(),
      });
      if (!put.ok) {
        const body: unknown = await put.json().catch(() => null);
        throw body ?? new Error(`upload PUT ${put.status}`);
      }
    },
    apiBaseUrl: apiBaseUrl(),
    getAccessToken,
    onStage,
  });
}

export function RiderDocumentsCard({ profile }: { profile: RiderProfile }) {
  const { t, locale } = useApp();
  const { applyProfile, photoPicker } = useRider();
  const [staged, setStaged] = useState<Partial<Record<RiderDocType, PickedPhoto>>>({});
  const [busy, setBusy] = useState<{ docType: RiderDocType; stage: DocumentUploadStage } | null>(
    null,
  );
  const [notice, setNotice] = useState<NoticeState>(null);

  const checklist = documentChecklist(profile.documents);
  const docLabel = (docType: RiderDocType) => t(`console.admin.kyc.docType.${docType}`);

  const pick = async (docType: RiderDocType, source: 'library' | 'camera') => {
    const outcome =
      source === 'library' ? await photoPicker.pickFromLibrary(1) : await photoPicker.takePhoto();
    if (outcome.kind === 'picked') {
      const photo = outcome.photos[0];
      if (photo === undefined || !judgeRiderDocument(photo)) {
        setNotice({ message: t('mobile.riderDocumentInvalid'), isError: true });
        return;
      }
      setStaged((current) => ({ ...current, [docType]: photo }));
      setNotice(null);
    } else if (outcome.kind === 'permission-denied') {
      setNotice({ message: t('mobile.riderDocumentDenied'), isError: true });
    } else if (outcome.kind === 'unavailable') {
      setNotice({ message: t('mobile.riderDocumentsUnavailable'), isError: true });
    }
    // cancelled: nothing to say.
  };

  const upload = async (docType: RiderDocType) => {
    const photo = staged[docType];
    if (photo === undefined || !judgeRiderDocument(photo)) {
      setNotice({ message: t('mobile.riderDocumentInvalid'), isError: true });
      return;
    }
    setNotice(null);
    setBusy({ docType, stage: 'grant' });
    try {
      const saved = await uploadDocument(docType, photo as UploadableDocument, (stage) =>
        setBusy({ docType, stage }),
      );
      applyProfile(saved);
      setStaged((current) => ({ ...current, [docType]: undefined }));
      setNotice({
        message: t('mobile.riderDocumentUploaded', { document: docLabel(docType) }),
        isError: false,
      });
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setBusy(null);
    }
  };

  const stageLabel = (stage: DocumentUploadStage): string => {
    switch (stage) {
      case 'grant':
        return t('mobile.riderDocumentUploadingGrant');
      case 'upload':
        return t('mobile.riderDocumentUploadingBytes');
      case 'confirm':
        return t('mobile.riderDocumentUploadingConfirm');
      case 'attach':
        return t('mobile.riderDocumentUploadingAttach');
    }
  };

  return (
    <Card>
      <CardTitle title={t('mobile.riderDocumentsTitle')} />
      <Text style={styles.cardLine}>{t('mobile.riderDocumentsHint')}</Text>
      {profile.kycStatus !== 'pending' ? (
        <InfoBanner message={t('mobile.riderResubmitWarning')} />
      ) : null}
      <Notice notice={notice} />
      {checklist.completeForApproval ? (
        <InfoBanner message={t('mobile.riderDocumentsComplete')} />
      ) : (
        <InfoBanner
          message={t('mobile.riderDocumentsIncomplete', {
            documents: [...checklist.missingRequired, ...checklist.rejectedRequired]
              .map(docLabel)
              .join(', '),
          })}
        />
      )}
      {!photoPicker.available ? (
        <InfoBanner message={t('mobile.riderDocumentsUnavailable')} />
      ) : null}

      {checklist.rows.map((row) => {
        const stagedPhoto = staged[row.docType];
        const rowBusy = busy?.docType === row.docType ? busy : null;
        const stagedName = stagedPhoto?.fileName ?? docLabel(row.docType);
        return (
          <View key={row.docType} style={styles.docRow}>
            <View style={styles.docTitleRow}>
              <Text style={styles.docTitle}>{docLabel(row.docType)}</Text>
              <Badge
                label={
                  row.required
                    ? t('mobile.riderDocumentRequired')
                    : t('mobile.riderDocumentOptional')
                }
                tone={row.required ? 'orange' : 'muted'}
              />
            </View>
            <Text style={styles.cardLine}>
              {row.state === 'missing'
                ? t('mobile.riderDocumentMissing')
                : t(`console.admin.kyc.docStatus.${row.state}`)}
            </Text>
            {row.state === 'rejected' ? (
              <Text style={styles.fieldError}>{t('mobile.riderDocumentRejectedHint')}</Text>
            ) : null}

            {stagedPhoto !== undefined ? (
              <>
                <Text style={styles.cardLine} numberOfLines={1}>
                  {t('mobile.riderDocumentStaged', { name: stagedName })}
                </Text>
                <PrimaryButton
                  label={
                    rowBusy !== null ? stageLabel(rowBusy.stage) : t('mobile.riderDocumentUpload')
                  }
                  onPress={() => void upload(row.docType)}
                  busy={rowBusy !== null}
                  disabled={busy !== null && rowBusy === null}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('mobile.riderDocumentRemoveStaged', { name: stagedName })}
                  accessibilityState={{ disabled: rowBusy !== null }}
                  disabled={rowBusy !== null}
                  onPress={() => setStaged((current) => ({ ...current, [row.docType]: undefined }))}
                  style={styles.removeButton}
                >
                  <Text style={styles.removeText}>{t('common.delete')}</Text>
                </Pressable>
              </>
            ) : photoPicker.available ? (
              <>
                <SecondaryButton
                  label={
                    row.state === 'missing'
                      ? t('mobile.riderDocumentAdd')
                      : t('mobile.riderDocumentReplace')
                  }
                  onPress={() => void pick(row.docType, 'library')}
                  disabled={busy !== null}
                />
                <SecondaryButton
                  label={t('mobile.riderDocumentTakePhoto')}
                  onPress={() => void pick(row.docType, 'camera')}
                  disabled={busy !== null}
                />
              </>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

// ---- status + summary ----------------------------------------------------------------------

export function RiderStatusCard({
  profile,
  onFix,
}: {
  profile: RiderProfile;
  /** Omit on the onboarding screen itself, where the form is already open. */
  onFix?: () => void;
}) {
  const { t, locale } = useApp();
  const { refresh, refreshing } = useRider();
  const [notice, setNotice] = useState<NoticeState>(null);
  const gate = riderGate(profile);

  const copy =
    gate === 'pending-documents'
      ? {
          title: t('mobile.riderStatusPendingDocsTitle'),
          body: t('mobile.riderStatusPendingDocsBody'),
        }
      : gate === 'rejected'
        ? { title: t('mobile.riderStatusRejectedTitle'), body: t('mobile.riderStatusRejectedBody') }
        : gate === 'expired'
          ? { title: t('mobile.riderStatusExpiredTitle'), body: t('mobile.riderStatusExpiredBody') }
          : {
              title: t('mobile.riderStatusPendingTitle'),
              body: t('mobile.riderStatusPendingBody'),
            };

  const doRefresh = async () => {
    setNotice(null);
    try {
      await refresh();
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    }
  };

  return (
    <Card>
      <CardTitle title={copy.title} />
      <Text style={styles.cardLine}>{copy.body}</Text>
      <Text style={styles.cardLine}>
        {t('mobile.riderKycStatusLabel')}: {t(`console.admin.kyc.kycStatus.${profile.kycStatus}`)}
      </Text>
      {profile.kycStatus === 'rejected' && profile.kycRejectionReason !== null ? (
        <View style={styles.block}>
          <Text style={styles.fieldLabel}>{t('mobile.riderRejectionReasonLabel')}</Text>
          <Text style={styles.cardLine}>{profile.kycRejectionReason}</Text>
        </View>
      ) : null}
      <Notice notice={notice} />
      {onFix !== undefined && (gate === 'rejected' || gate === 'expired') ? (
        <PrimaryButton label={t('mobile.riderFixAndResubmit')} onPress={onFix} />
      ) : onFix !== undefined ? (
        <SecondaryButton label={t('mobile.riderEditProfileRow')} onPress={onFix} />
      ) : null}
      <SecondaryButton
        label={refreshing ? t('mobile.riderRefreshingStatus') : t('mobile.riderRefreshStatus')}
        onPress={() => void doRefresh()}
        busy={refreshing}
      />
    </Card>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue}>{value}</Text>
    </View>
  );
}

export function RiderProfileSummary({ profile }: { profile: RiderProfile }) {
  const { t, locale } = useApp();
  const digits = (value: string) => localizeDigits(value, locale === 'ne');
  return (
    <Card>
      <CardTitle title={t('mobile.riderProfileSummaryTitle')} />
      <SummaryRow
        label={t('mobile.riderKycStatusLabel')}
        value={t(`console.admin.kyc.kycStatus.${profile.kycStatus}`)}
      />
      <SummaryRow
        label={t('mobile.riderAvailabilityLabel')}
        value={t(`console.admin.kyc.availability.${profile.status}`)}
      />
      <SummaryRow
        label={t('console.admin.kyc.citizenship')}
        value={maskedDisplay(profile.citizenshipNumberMasked, locale)}
      />
      <SummaryRow
        label={t('console.admin.kyc.license')}
        value={maskedDisplay(profile.licenseNumberMasked, locale)}
      />
      <SummaryRow
        label={t('console.admin.kyc.licenseExpiry')}
        value={digits(profile.licenseExpiry)}
      />
      <SummaryRow
        label={t('console.admin.kyc.vehicle')}
        value={`${t(`console.admin.kyc.vehicleType.${profile.vehicleType}`)} · ${vehicleDisplay(profile.vehicleNumber, locale)}`}
      />
      <SummaryRow label={t('console.admin.kyc.address')} value={profile.addressText} />
      <SummaryRow
        label={t('mobile.riderRatingLabel')}
        value={
          profile.ratingCount > 0
            ? t('console.admin.kyc.rating', {
                rating: digits(profile.ratingAvg),
                count: digits(String(profile.ratingCount)),
              })
            : t('common.none')
        }
      />
      <SummaryRow
        label={t('mobile.riderDeliveriesLabel')}
        value={digits(String(profile.totalDeliveries))}
      />
      <SummaryRow
        label={t('mobile.riderCommissionLabel')}
        value={`${formatPercent(profile.riderCommissionRate, locale)}%`}
      />
      <SummaryRow
        label={t('mobile.riderPerDeliveryBonusLabel')}
        value={formatCardMoney(profile.perDeliveryBonus, locale)}
      />
    </Card>
  );
}

// ---- availability toggle ---------------------------------------------------------------------

export function RiderAvailabilityCard({ profile }: { profile: RiderProfile }) {
  const { t, locale, user } = useApp();
  const insets = useSafeAreaInsets();
  const { applyAvailabilityResult, locationProvider, refresh } = useRider();
  const { noteOnlinePin } = useRiderOps();
  const [busy, setBusy] = useState<'online' | 'offline' | null>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [showManualPin, setShowManualPin] = useState(false);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');

  const action = availabilityAction(profile, kathmanduDate(new Date()));
  const isOnline = profile.status === 'online';

  const goOnline = async (
    pin: { latitude: number; longitude: number },
    source: 'gps' | 'manual',
  ) => {
    setBusy('online');
    setNotice(null);
    try {
      const result = await getApiClient().operations.goRiderOnline({ body: onlineBody(pin) });
      applyAvailabilityResult(result);
      // The online call recorded this pin; the streamer (T10.07)
      // takes it as its baseline and keeps it fresh from here.
      noteOnlinePin(pin, source);
      setShowManualPin(false);
      setNotice({ message: t('mobile.riderOnlineSuccess'), isError: false });
    } catch (error) {
      const rendered = renderApiError(error, locale);
      if (rendered.code === 'LOCATION_REQUIRED') setShowManualPin(true);
      if (rendered.code === 'KYC_REQUIRED' || rendered.code === 'RIDER_BUSY') {
        await refresh().catch(() => undefined);
      }
      setNotice({ message: rendered.message, isError: true });
    } finally {
      setBusy(null);
    }
  };

  const goOffline = async () => {
    setBusy('offline');
    setNotice(null);
    try {
      const result = await getApiClient().operations.goRiderOffline();
      applyAvailabilityResult(result);
      setNotice({ message: t('mobile.riderOfflineSuccess'), isError: false });
    } catch (error) {
      const rendered = renderApiError(error, locale);
      if (rendered.code === 'RIDER_BUSY') await refresh().catch(() => undefined);
      setNotice({ message: rendered.message, isError: true });
    } finally {
      setBusy(null);
    }
  };

  /**
   * One tap, one fix, one call (T6.03): GPS first; when the
   * package/permission/fix is unavailable the rider explicitly
   * chooses their current area — coordinates are never invented.
   * Either way the pin hands over to the T10.07 streamer, which
   * keeps dispatch freshness (GPS fixes, or the chosen area
   * re-pinged on the heartbeat with an update control).
   */
  const requestOnline = async () => {
    setNotice(null);
    const permission = await locationProvider.requestPermission();
    if (permission === 'granted') {
      const outcome = await locationProvider.currentPosition();
      if (outcome.kind === 'available') {
        await goOnline({ latitude: outcome.latitude, longitude: outcome.longitude }, 'gps');
        return;
      }
      setShowManualPin(true);
      setNotice({
        message:
          outcome.kind === 'outside-nepal'
            ? t('web.location.outsideNepal')
            : t('mobile.riderOnlineGpsUnavailable'),
        isError: true,
      });
      return;
    }
    setShowManualPin(true);
    setNotice({
      message:
        permission === 'denied'
          ? t('mobile.riderOnlineGpsDenied')
          : t('mobile.riderOnlineGpsUnavailable'),
      isError: true,
    });
  };

  const goOnlineManual = async () => {
    const pin = parseManualPin(latitude, longitude, '');
    if (pin === null) {
      setNotice({ message: t('mobile.riderPinRequired'), isError: true });
      return;
    }
    await goOnline({ latitude: pin.latitude, longitude: pin.longitude }, 'manual');
  };

  const toggleDisabled = busy !== null || action.kind === 'blocked';
  const statusLine =
    profile.status === 'busy'
      ? t('mobile.riderBusyNow')
      : isOnline
        ? t('mobile.riderOnlineNow')
        : t('mobile.riderOfflineNow');
  const blockedLine =
    action.kind === 'blocked'
      ? action.reason === 'not-approved'
        ? t('mobile.riderOnlineNeedsApproval')
        : action.reason === 'licence-lapsed'
          ? t('mobile.riderOnlineLicenceLapsed')
          : null
      : null;

  const riderName = user?.fullName ?? t('mobile.riderAppName');
  return (
    <>
      {/* Stitch dashboard header: floating Boss mark, Namaste
          name, zone; online state lives in the white card below. */}
      <View style={[styles.headerCard, { paddingTop: Math.max(16, insets.top + 10) }]}>
        <View style={styles.headerRow}>
          <BrandMark size={44} />
          <View style={styles.headerBody}>
            <Text style={styles.headerName} accessibilityRole="header" numberOfLines={1}>
              {t('web.account.welcome', { name: riderName })}
            </Text>
            <Text style={styles.headerStatus} numberOfLines={1}>
              {profile.addressText}
            </Text>
          </View>
          <OnlinePill status={profile.status} />
        </View>
      </View>
      <View style={styles.onlineCard}>
        <View style={styles.onlineBody}>
          <Text
            style={[styles.onlineEyebrow, isOnline && styles.onlineEyebrowOn]}
            accessibilityLiveRegion="polite"
          >
            {profile.status === 'busy'
              ? t('mobile.riderBusyDelivery')
              : isOnline
                ? t('mobile.riderOnlineShort')
                : t('mobile.riderOfflineShort')}
          </Text>
          <Text style={styles.onlineTitle}>{statusLine}</Text>
        </View>
        {profile.status !== 'busy' ? (
          <Switch
            accessibilityLabel={isOnline ? t('rider.goOffline') : t('rider.goOnline')}
            accessibilityState={{ disabled: toggleDisabled, checked: isOnline }}
            disabled={toggleDisabled}
            value={isOnline}
            onValueChange={(next) => void (next ? requestOnline() : goOffline())}
            trackColor={{ false: '#D8D2C4', true: theme.primary }}
            thumbColor={theme.card}
            hitSlop={12}
          />
        ) : null}
      </View>
      {blockedLine !== null ? <InfoBanner message={blockedLine} /> : null}
      <Notice notice={notice} />
      {action.kind === 'go-online' && !showManualPin ? (
        <AccentButton
          label={busy === 'online' ? t('mobile.riderGoingOnline') : t('rider.goOnline')}
          onPress={() => void requestOnline()}
          busy={busy === 'online'}
          disabled={busy !== null}
        />
      ) : null}
      {showManualPin && action.kind === 'go-online' ? (
        <View style={styles.pinCard}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('mobile.riderOnlineLocationTitle')}
          </Text>
          <Text style={styles.hint}>{t('mobile.riderOnlineLocationHint')}</Text>
          <PinPicker
            latitude={latitude}
            longitude={longitude}
            onChange={(lat, lng) => {
              setLatitude(lat);
              setLongitude(lng);
            }}
          />
          <PrimaryButton
            label={
              busy === 'online' ? t('mobile.riderGoingOnline') : t('mobile.riderOnlineWithPin')
            }
            onPress={() => void goOnlineManual()}
            busy={busy === 'online'}
            disabled={busy !== null}
          />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  block: { gap: 10 },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.muted },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: theme.ink, marginTop: 6 },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  fieldError: { fontSize: 14, lineHeight: 20, color: theme.danger },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pinRow: { flexDirection: 'row', gap: 12 },
  pinField: { flex: 1 },
  docRow: {
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingTop: 12,
    gap: 8,
  },
  docTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  docTitle: { fontSize: 16, fontWeight: '700', color: theme.ink },
  removeButton: {
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
  },
  removeText: { fontSize: 15, fontWeight: '600', color: theme.danger },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  summaryLabel: { fontSize: 15, color: theme.muted, flexShrink: 1 },
  summaryValue: {
    fontSize: 15,
    fontWeight: '600',
    color: theme.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
  switchRow: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  switchLabel: { flex: 1, fontSize: 17, fontWeight: '700', color: theme.ink },
  headerCard: {
    marginHorizontal: -16,
    marginTop: -16,
    backgroundColor: theme.deep,
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 12,
  },
  onlineCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 18,
    ...cardShadow,
  },
  onlineBody: { flex: 1, gap: 4 },
  onlineEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  onlineEyebrowOn: { color: theme.freshText },
  onlineTitle: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: theme.ink },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerBody: { flex: 1, gap: 2 },
  headerName: { fontSize: 20, fontWeight: '800', color: theme.onPrimary },
  headerStatus: { fontSize: 14, lineHeight: 19, color: 'rgba(255,255,255,0.72)' },
  headerHint: { fontSize: 14, lineHeight: 20, color: theme.onPrimary },
  onlinePill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: theme.lime,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  onlinePillOn: { backgroundColor: theme.fresh, borderColor: theme.fresh },
  onlinePillText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: theme.lime,
  },
  onlinePillTextOn: { color: theme.onPrimary },
  switchLabelDark: { flex: 1, fontSize: 16, fontWeight: '700', color: theme.onPrimary },
  pinCard: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 18,
    gap: 10,
    ...cardShadow,
  },
});
