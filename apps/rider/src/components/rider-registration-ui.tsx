import { ApiClientError } from '@etarkari/shared/api-types';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { apiBaseUrl, getAccessToken, getApiClient, uploadTimeoutSignal } from '../lib/api';
import { useApp } from '../lib/app-provider';
import { useConnectivity } from '../lib/connectivity-provider';
import { serverActionBlocked } from '../lib/offline';
import { renderApiError } from '../lib/errors';
import type { PickedPhoto } from '../lib/photo-picker';
import { judgeRiderDocument, RIDER_VEHICLE_TYPES, type RiderDocType } from '../lib/rider';
import {
  uploadRiderDocumentWith,
  type DocumentUploadStage,
  type UploadableDocument,
} from '../lib/rider-document-upload';
import {
  registrationDraftBody,
  registrationFormFromDraft,
  registrationStepProblems,
  resumeStep,
  type RegistrationForm,
  type RegistrationStep,
  type RiderRegistration,
} from '../lib/rider-redesign';
import { useRider } from '../lib/rider-provider';
import { theme, TOUCH_TARGET } from '../lib/theme';
import { Card, CardTitle, CheckRow, TextField } from './checkout-ui';
import { Badge, Chip, ErrorState, LoadingState, Notice } from './discovery-ui';
import { PinPicker } from './rider-ui';
import { AccentButton, InfoBanner, PrimaryButton, SecondaryButton } from './ui';

/**
 * 3-step KYC registration (redesign Phase E, design r1) wired to
 * the Phase F registration API: personal → citizenship/licence/
 * vehicle → documents + consent. Draft saves at every step
 * (resume where you left), identity numbers are entry-only and
 * shown masked, documents upload through the private grant flow,
 * and submitted/pending/rejected/approved states render from the
 * server's registration status — never guessed locally.
 */

type NoticeState = { message: string; isError: boolean } | null;

const ALL_DOC_TYPES: readonly RiderDocType[] = [
  'nid_front',
  'nid_back',
  'license',
  'selfie',
  'vehicle_photo',
  'vehicle_registration',
];

export function RiderRegistrationWizard({ onApproved }: { onApproved?: () => void }) {
  const { t, locale, user } = useApp();
  const { photoPicker, refresh } = useRider();
  const { offline } = useConnectivity();
  const [draft, setDraft] = useState<RiderRegistration | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [step, setStep] = useState<RegistrationStep>(1);
  const [form, setForm] = useState<RegistrationForm>(() =>
    registrationFormFromDraft(null, user?.fullName ?? ''),
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [staged, setStaged] = useState<Partial<Record<RiderDocType, PickedPhoto>>>({});
  const [uploading, setUploading] = useState<{
    docType: RiderDocType;
    stage: DocumentUploadStage;
  } | null>(null);

  const load = async () => {
    setLoadError(null);
    try {
      const registration = await getApiClient().operations.getRiderRegistration();
      setDraft(registration);
      setForm(registrationFormFromDraft(registration, user?.fullName ?? ''));
      setStep(resumeStep(registration));
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        setDraft(null);
      } else {
        setLoadError(error);
      }
    } finally {
      setLoaded(true);
    }
  };

  useEffect(() => {
    void load();
    // Mount-only: the wizard owns the draft from here.
  }, []);

  const patch = (values: Partial<RegistrationForm>) =>
    setForm((current) => ({ ...current, ...values }));

  const saveDraft = async (nextStep: RegistrationStep): Promise<RiderRegistration | null> => {
    if (serverActionBlocked(offline)) {
      // KYC draft/submit is a server action: block cleanly,
      // keep the typed form on screen, nothing sent.
      setNotice({ message: t('mobile.offlineActionBlocked'), isError: true });
      return null;
    }
    setBusy(true);
    setNotice(null);
    try {
      const saved = await getApiClient().operations.saveRiderRegistrationDraft({
        body: registrationDraftBody(form, nextStep),
      });
      setDraft(saved);
      setForm((current) => ({
        ...current,
        citizenshipNumber: '',
        licenseNumber: '',
      }));
      return saved;
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const continueStep = async () => {
    const problems = registrationStepProblems(form, step, draft);
    if (problems.length > 0) {
      setNotice({ message: t('mobile.riderFieldInvalid'), isError: true });
      return;
    }
    const next = (step + 1) as RegistrationStep;
    const saved = await saveDraft(next);
    if (saved !== null) {
      setStep(next);
      setNotice({ message: t('mobile.riderDraftSaved'), isError: false });
    }
  };

  const submit = async () => {
    if (!form.consent) {
      setNotice({ message: t('mobile.riderConsentRequired'), isError: true });
      return;
    }
    const saved = await saveDraft(3);
    if (saved === null) return;
    setBusy(true);
    try {
      const result =
        saved.status === 'rejected'
          ? await getApiClient().operations.resubmitRiderRegistration()
          : await getApiClient().operations.submitRiderRegistration();
      setDraft(result);
      setNotice({ message: t('mobile.riderRegistrationPending'), isError: false });
      void refresh().catch(() => undefined);
    } catch (error) {
      const rendered = renderApiError(error, locale);
      setNotice({ message: rendered.message, isError: true });
      void load();
    } finally {
      setBusy(false);
    }
  };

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
  };

  const upload = async (docType: RiderDocType) => {
    const photo = staged[docType];
    if (photo === undefined || !judgeRiderDocument(photo)) return;
    // Documents attach to a draft; make sure one exists first.
    if (draft === null) {
      const saved = await saveDraft(3);
      if (saved === null) return;
    }
    setUploading({ docType, stage: 'grant' });
    setNotice(null);
    try {
      const saved = await uploadRiderDocumentWith<RiderRegistration>(
        docType,
        photo as UploadableDocument,
        {
          createUpload: (body) => getApiClient().operations.createUpload({ body }),
          confirmUpload: (uploadId) =>
            getApiClient().operations.confirmUpload({ path: { id: uploadId } }),
          attachDocument: (type, uploadId) =>
            getApiClient().operations.attachRiderRegistrationDocument({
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
          onStage: (stage) => setUploading({ docType, stage }),
        },
      );
      setDraft(saved);
      setStaged((current) => ({ ...current, [docType]: undefined }));
      setNotice({
        message: t('mobile.riderDocumentUploaded', {
          document: t(`console.admin.kyc.docType.${docType}`),
        }),
        isError: false,
      });
    } catch (error) {
      setNotice({ message: renderApiError(error, locale).message, isError: true });
    } finally {
      setUploading(null);
    }
  };

  if (!loaded) return <LoadingState />;
  if (loadError !== null) {
    return (
      <ErrorState
        title={t('mobile.riderLoadErrorTitle')}
        error={renderApiError(loadError, locale)}
        onRetry={() => void load()}
      />
    );
  }

  const status = draft?.status ?? 'draft';
  if (status === 'submitted' || status === 'under_review') {
    return (
      <Card>
        <CardTitle title={t('mobile.riderRegistrationPending')} />
        <Text style={styles.line}>{t('mobile.riderRegistrationPendingBody')}</Text>
        <SecondaryButton label={t('mobile.riderRefreshStatus')} onPress={() => void load()} />
      </Card>
    );
  }
  if (status === 'approved') {
    return (
      <Card>
        <CardTitle title={t('mobile.riderRegistrationApproved')} />
        <PrimaryButton label={t('web.nav.home')} onPress={() => onApproved?.()} />
      </Card>
    );
  }

  const stepTitle =
    step === 1
      ? t('mobile.riderStepPersonal')
      : step === 2
        ? t('mobile.riderStepIdentity')
        : t('mobile.riderStepDocuments');
  const missing = draft?.missingDocuments ?? [];

  const stepTitles = [
    t('mobile.riderStepProfile'),
    t('mobile.riderStepVehicleKyc'),
    t('mobile.riderStepDocumentsShort'),
    t('mobile.riderStepApproval'),
  ];
  return (
    <Card>
      {/* Sheet stepper: Profile → Vehicle & KYC → Documents → Approval. */}
      <View
        style={styles.stepper}
        accessibilityRole="progressbar"
        accessibilityLabel={t('mobile.riderStepOf', { step, total: 4 })}
        accessibilityValue={{ min: 0, max: 4, now: step }}
      >
        {stepTitles.map((title, index) => {
          const n = index + 1;
          const done = n < step;
          const active = n === step;
          return (
            <View key={title} style={styles.stepCell}>
              <View style={styles.stepDotRow}>
                <View
                  style={[
                    styles.stepLine,
                    (done || active) && styles.stepLineDone,
                    index === 0 && styles.stepLineHidden,
                  ]}
                />
                <View
                  style={[
                    styles.stepDot,
                    done && styles.stepDotDone,
                    active && styles.stepDotActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.stepDotText,
                      (done || active) && styles.stepDotTextOn,
                    ]}
                    maxFontSizeMultiplier={1.1}
                  >
                    {n}
                  </Text>
                </View>
                <View
                  style={[
                    styles.stepLine,
                    done && styles.stepLineDone,
                    index === stepTitles.length - 1 && styles.stepLineHidden,
                  ]}
                />
              </View>
              <Text
                style={[styles.stepLabel, (done || active) && styles.stepLabelActive]}
                numberOfLines={2}
              >
                {title}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={styles.wizardTitle} accessibilityRole="header">
        {t('mobile.riderRegisterPartnerTitle')}
      </Text>
      <Text style={styles.line}>{stepTitle}</Text>
      {status === 'rejected' ? (
        <InfoBanner
          message={`${t('mobile.riderRegistrationRejectedBody')}${
            draft?.rejectionReasonCode != null
              ? ` ${t('mobile.riderRejectionCode', { reason: draft.rejectionReasonCode })}`
              : ''
          }${draft?.rejectionNote != null ? ` ${draft.rejectionNote}` : ''}`}
        />
      ) : null}
      <Notice notice={notice} />

      {step === 1 ? (
        <>
          <TextField
            label={t('mobile.riderFullName')}
            value={form.fullName}
            onChangeText={(value) => patch({ fullName: value })}
            placeholder={t('web.auth.fullNamePlaceholder')}
            maxLength={100}
          />
          <TextField
            label={t('mobile.riderAddressLabel')}
            value={form.addressText}
            onChangeText={(value) => patch({ addressText: value })}
            placeholder={t('mobile.riderAddressPlaceholder')}
            maxLength={500}
          />
          <Text style={styles.label}>{t('mobile.riderHomePinTitle')}</Text>
          <Text style={styles.line}>{t('mobile.riderHomePinHint')}</Text>
          <PinPicker
            latitude={form.latitude}
            longitude={form.longitude}
            onChange={(latitude, longitude) => patch({ latitude, longitude })}
          />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Text style={styles.sectionEyebrow}>{t('mobile.riderVehicleSelection')}</Text>
          <TextField
            label={t('mobile.riderCitizenshipLabel')}
            value={form.citizenshipNumber}
            onChangeText={(value) => patch({ citizenshipNumber: value })}
            autoCapitalize="characters"
            maxLength={40}
          />
          <Text style={styles.line}>
            {draft?.citizenshipNumberMasked != null
              ? t('mobile.riderCurrentMasked', { masked: draft.citizenshipNumberMasked })
              : t('mobile.riderCitizenshipHint')}
          </Text>
          <TextField
            label={t('mobile.riderLicenseLabel')}
            value={form.licenseNumber}
            onChangeText={(value) => patch({ licenseNumber: value })}
            autoCapitalize="characters"
            maxLength={40}
          />
          <Text style={styles.line}>
            {draft?.licenseNumberMasked != null
              ? t('mobile.riderCurrentMasked', { masked: draft.licenseNumberMasked })
              : t('mobile.riderLicenseHint')}
          </Text>
          <TextField
            label={t('mobile.riderLicenseExpiryLabel')}
            value={form.licenseExpiry}
            onChangeText={(value) => patch({ licenseExpiry: value })}
            placeholder={t('mobile.riderLicenseExpiryPlaceholder')}
            keyboardType="numbers-and-punctuation"
            autoCapitalize="none"
            maxLength={10}
          />
          <Text style={styles.label}>{t('mobile.riderVehicleTypeLabel')}</Text>
          <View style={styles.chipRow}>
            {RIDER_VEHICLE_TYPES.map((vehicleType) => (
              <Chip
                key={vehicleType}
                label={t(`console.admin.kyc.vehicleType.${vehicleType}`)}
                selected={form.vehicleType === vehicleType}
                onPress={() => patch({ vehicleType })}
              />
            ))}
          </View>
          <TextField
            label={t('mobile.riderVehicleNumberLabel')}
            value={form.vehicleNumber}
            onChangeText={(value) => patch({ vehicleNumber: value })}
            placeholder={t('mobile.riderVehicleNumberPlaceholder')}
            autoCapitalize="characters"
            maxLength={30}
          />
          <Text style={styles.line}>
            {form.vehicleType === 'bicycle'
              ? t('mobile.riderBicycleNumberHint')
              : t('mobile.riderVehicleNumberHint')}
          </Text>
        </>
      ) : null}

      {step === 3 ? (
        <>
          <Text style={styles.sectionEyebrow}>{t('mobile.riderKycDocumentUploads')}</Text>
          <Text style={styles.line}>{t('mobile.riderDocumentsHint')}</Text>
          {missing.length > 0 ? (
            <InfoBanner
              message={t('mobile.riderMissingItems', {
                items: missing.map((doc) => t(`console.admin.kyc.docType.${doc}`)).join(', '),
              })}
            />
          ) : null}
          {!photoPicker.available ? (
            <InfoBanner message={t('mobile.riderDocumentsUnavailable')} />
          ) : null}
          {ALL_DOC_TYPES.map((docType) => {
            const attached = draft?.documents.find((doc) => doc.docType === docType);
            const required = draft?.requiredDocuments.includes(docType) ?? false;
            const stagedPhoto = staged[docType];
            const rowBusy = uploading?.docType === docType;
            return (
              <View key={docType} style={styles.docRow}>
                <View style={styles.docTitleRow}>
                  <Text style={styles.docTitle}>{t(`console.admin.kyc.docType.${docType}`)}</Text>
                  <Badge
                    label={
                      required
                        ? t('mobile.riderDocumentRequired')
                        : t('mobile.riderDocumentOptional')
                    }
                    tone={required ? 'orange' : 'muted'}
                  />
                </View>
                <Text style={styles.line}>
                  {attached === undefined
                    ? t('mobile.riderDocumentMissing')
                    : t(`console.admin.kyc.docStatus.${attached.status}`)}
                </Text>
                {stagedPhoto !== undefined ? (
                  <>
                    <Text style={styles.line} numberOfLines={1}>
                      {t('mobile.riderDocumentStaged', {
                        name: stagedPhoto.fileName ?? t(`console.admin.kyc.docType.${docType}`),
                      })}
                    </Text>
                    <PrimaryButton
                      label={t('mobile.riderDocumentUpload')}
                      onPress={() => void upload(docType)}
                      busy={rowBusy}
                      disabled={uploading !== null && !rowBusy}
                    />
                  </>
                ) : photoPicker.available ? (
                  <View style={styles.docActions}>
                    <SecondaryButton
                      label={
                        attached === undefined
                          ? t('mobile.riderDocumentAdd')
                          : t('mobile.riderDocumentReplace')
                      }
                      onPress={() => void pick(docType, 'library')}
                      disabled={uploading !== null}
                    />
                    <SecondaryButton
                      label={t('mobile.riderDocumentTakePhoto')}
                      onPress={() => void pick(docType, 'camera')}
                      disabled={uploading !== null}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
          <CheckRow
            label={t('mobile.riderConsent')}
            checked={form.consent}
            onPress={() => patch({ consent: !form.consent })}
          />
        </>
      ) : null}

      <View style={styles.actions}>
        {step > 1 ? (
          <SecondaryButton
            label={t('mobile.riderBackStep')}
            onPress={() => setStep((step - 1) as RegistrationStep)}
            disabled={busy}
          />
        ) : null}
        <SecondaryButton
          label={t('mobile.riderSaveDraft')}
          onPress={() =>
            void saveDraft(step).then((saved) => {
              if (saved !== null) {
                setNotice({ message: t('mobile.riderDraftSaved'), isError: false });
              }
            })
          }
          busy={busy}
        />
        {step < 3 ? (
          <AccentButton
            label={t('mobile.riderContinueToStep', { step: step + 1 })}
            onPress={() => void continueStep()}
            busy={busy}
          />
        ) : (
          <AccentButton
            label={
              status === 'rejected' ? t('mobile.riderResubmit') : t('mobile.riderSubmitApplication')
            }
            onPress={() => void submit()}
            busy={busy}
          />
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('mobile.riderRefreshStatus')}
        onPress={() => void load()}
        style={styles.refreshRow}
      >
        <Text style={styles.refreshText}>{t('mobile.riderRefreshStatus')}</Text>
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  wizardTitle: { fontSize: 24, fontWeight: '800', color: theme.ink },
  stepper: { flexDirection: 'row', marginBottom: 4 },
  stepCell: { flex: 1, alignItems: 'center', gap: 6 },
  stepDotRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch' },
  stepLine: { flex: 1, height: 2, backgroundColor: theme.border },
  stepLineDone: { backgroundColor: theme.primary },
  stepLineHidden: { backgroundColor: 'transparent' },
  stepDot: {
    width: 28,
    height: 28,
    borderRadius: 999,
    backgroundColor: '#EFEAE0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotDone: { backgroundColor: theme.primary },
  stepDotActive: { backgroundColor: theme.cta },
  stepDotText: { fontSize: 13, fontWeight: '800', color: theme.muted },
  stepDotTextOn: { color: theme.onPrimary },
  sectionEyebrow: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.ink,
    marginTop: 6,
  },
  stepCount: { fontSize: 13, fontWeight: '800', letterSpacing: 0.6, color: theme.orangeText },
  stepLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: theme.muted,
    textAlign: 'center',
  },
  stepLabelActive: { color: theme.orangeText, fontWeight: '800' },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: theme.border,
    overflow: 'hidden',
  },
  progressFill: { height: '100%', backgroundColor: theme.orange, borderRadius: 999 },
  label: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.muted,
  },
  line: { fontSize: 14, lineHeight: 20, color: theme.muted },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  docRow: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#C9BFA9',
    borderRadius: 12,
    backgroundColor: theme.cream,
    padding: 14,
    gap: 8,
  },
  docTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  docTitle: { flex: 1, fontSize: 15, fontWeight: '700', color: theme.ink },
  docActions: { gap: 8 },
  actions: { gap: 10, marginTop: 6 },
  refreshRow: { minHeight: TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  refreshText: { fontSize: 15, fontWeight: '700', color: theme.orangeText },
});
