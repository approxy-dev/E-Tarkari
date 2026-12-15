import { createTranslator } from '@etarkari/shared/i18n';
import { describe, expect, it, vi } from 'vitest';
import {
  availabilityAction,
  applyAvailability,
  canonicalIdentityNumber,
  canonicalVehicleNumber,
  conflictFieldForCode,
  documentChecklist,
  emptyRiderForm,
  formFieldForServerField,
  isCalendarDate,
  judgeCreateRiderForm,
  judgeEditRiderForm,
  judgeLicenceExpiry,
  judgeRiderDocument,
  kathmanduDate,
  licenceLapsedOn,
  maskedDisplay,
  maskIdentityNumber,
  onlineBody,
  riderFormFromProfile,
  riderGate,
  shouldPollRiderStatus,
  vehicleDisplay,
  type RiderDocument,
  type RiderFormValues,
  type RiderProfile,
} from './rider';
import { uploadRiderDocumentWith } from './rider-document-upload';

/**
 * T10.06 pure logic: onboarding validation mirroring the API
 * (phase6-notes §1), the document checklist against the admin
 * approval rule (§2), the status gate, masking display, vehicle/
 * licence rules, the availability decision (§3) and the private
 * document upload flow against fakes.
 */

const TODAY = '2026-12-14';

function profile(overrides: Partial<RiderProfile> = {}): RiderProfile {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    addressText: 'Kathmandu-2',
    latitude: 28.6833,
    longitude: 80.6,
    citizenshipNumberMasked: '****1234',
    licenseNumberMasked: '****5678',
    licenseExpiry: '2030-01-15',
    vehicleType: 'motorcycle',
    vehicleNumber: 'SU1PA1111',
    kycStatus: 'pending',
    kycRejectionReason: null,
    status: 'offline',
    riderCommissionRate: '80.00',
    perDeliveryBonus: '5.00',
    ratingAvg: '0.00',
    ratingCount: 0,
    totalDeliveries: 0,
    documents: [],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function doc(
  docType: RiderDocument['docType'],
  status: RiderDocument['status'] = 'pending',
): RiderDocument {
  return {
    docType,
    status,
    uploadId: '22222222-2222-4222-8222-222222222222',
    createdAt: '2026-12-14T00:00:00.000Z',
  };
}

function validForm(overrides: Partial<RiderFormValues> = {}): RiderFormValues {
  return {
    addressText: '  Kathmandu-2, near the bus park ',
    latitude: '28.6833',
    longitude: '80.6',
    citizenshipNumber: '27-01-72-01234',
    licenseNumber: '01 06 123456',
    licenseExpiry: '2030-01-15',
    vehicleType: 'motorcycle',
    vehicleNumber: 'SU 1 PA 1111',
    ...overrides,
  };
}

describe('identity and vehicle canonicalisation', () => {
  it('canonicalises identity numbers across spellings and Devanagari digits', () => {
    expect(canonicalIdentityNumber('27-01-72-01234')).toBe('27017201234');
    expect(canonicalIdentityNumber('27 01 72 01234')).toBe('27017201234');
    expect(canonicalIdentityNumber('२७-०१-७२-०१२३४')).toBe('27017201234');
    expect(canonicalIdentityNumber('ab/12.cd')).toBe('AB12CD');
  });

  it('refuses identity numbers the API would refuse', () => {
    expect(canonicalIdentityNumber('1234')).toBeNull(); // typed < 5
    expect(canonicalIdentityNumber('12-34')).toBeNull(); // canonical < 5
    expect(canonicalIdentityNumber('a'.repeat(31))).toBeNull(); // canonical > 30
    expect(canonicalIdentityNumber('27@01#72')).toBeNull(); // symbols
    expect(canonicalIdentityNumber('नागरिकता१२३')).toBeNull(); // ASCII only, like the API
    expect(canonicalIdentityNumber('')).toBeNull();
  });

  it('canonicalises vehicle numbers, keeping Devanagari letters', () => {
    expect(canonicalVehicleNumber('SU 1 PA 1111')).toBe('SU1PA1111');
    expect(canonicalVehicleNumber('su-1-pa-1111')).toBe('SU1PA1111');
    expect(canonicalVehicleNumber('बा १ प १२३४')).toBe('बा1प1234');
    expect(canonicalVehicleNumber('frame-9x')).toBe('FRAME9X');
  });

  it('refuses vehicle numbers the API would refuse', () => {
    expect(canonicalVehicleNumber('')).toBeNull();
    expect(canonicalVehicleNumber('A')).toBeNull(); // canonical < 2
    expect(canonicalVehicleNumber('SU@1111')).toBeNull();
    expect(canonicalVehicleNumber('a'.repeat(31))).toBeNull();
  });
});

describe('masking display', () => {
  it('masks to the last four and localises digits without unmasking', () => {
    expect(maskIdentityNumber('27017201234')).toBe('****1234');
    expect(maskedDisplay('****1234', 'en')).toBe('****1234');
    expect(maskedDisplay('****1234', 'ne')).toBe('****१२३४');
    expect(vehicleDisplay('SU1PA1111', 'ne')).toBe('SU१PA११११');
    expect(vehicleDisplay('SU1PA1111', 'en')).toBe('SU1PA1111');
  });
});

describe('licence expiry', () => {
  it('judges format, real calendar dates and Devanagari digits', () => {
    expect(judgeLicenceExpiry('2030-01-15', TODAY)).toEqual({ verdict: 'ok', date: '2030-01-15' });
    expect(judgeLicenceExpiry('२०३०-०१-१५', TODAY)).toEqual({ verdict: 'ok', date: '2030-01-15' });
    expect(judgeLicenceExpiry('15/01/2030', TODAY).verdict).toBe('format');
    expect(judgeLicenceExpiry('2030-02-31', TODAY).verdict).toBe('format');
    expect(judgeLicenceExpiry('2030-13-01', TODAY).verdict).toBe('format');
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2030-02-29')).toBe(false);
  });

  it('requires strictly future and at most twenty years out', () => {
    expect(judgeLicenceExpiry(TODAY, TODAY).verdict).toBe('not-future');
    expect(judgeLicenceExpiry('2026-12-13', TODAY).verdict).toBe('not-future');
    expect(judgeLicenceExpiry('2026-12-15', TODAY).verdict).toBe('ok');
    expect(judgeLicenceExpiry('2046-12-14', TODAY).verdict).toBe('ok');
    expect(judgeLicenceExpiry('2046-12-15', TODAY).verdict).toBe('too-far');
    expect(licenceLapsedOn(TODAY, TODAY)).toBe(true);
    expect(licenceLapsedOn('2026-12-15', TODAY)).toBe(false);
  });

  it('reads the Kathmandu date across the UTC boundary', () => {
    // 2026-12-14T18:30Z is already 2026-12-15 in Kathmandu (+05:45).
    expect(kathmanduDate(new Date('2026-12-14T18:30:00.000Z'))).toBe('2026-12-15');
    expect(kathmanduDate(new Date('2026-12-14T10:00:00.000Z'))).toBe('2026-12-14');
  });
});

describe('create form judgement', () => {
  it('builds the exact CreateRiderBody, canonicalised', () => {
    const judgement = judgeCreateRiderForm(validForm(), TODAY);
    expect(judgement.ok).toBe(true);
    expect(judgement.body).toEqual({
      addressText: 'Kathmandu-2, near the bus park',
      latitude: 28.6833,
      longitude: 80.6,
      citizenshipNumber: '27017201234',
      licenseNumber: '0106123456',
      licenseExpiry: '2030-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: 'SU1PA1111',
    });
  });

  it('accepts Devanagari digits everywhere numbers are typed', () => {
    const judgement = judgeCreateRiderForm(
      validForm({
        latitude: '२८.६८३३',
        longitude: '८०.६',
        citizenshipNumber: '२७-०१-७२-०१२३४',
        licenseExpiry: '२०३०-०१-१५',
        vehicleNumber: 'SU १ PA ११११',
      }),
      TODAY,
    );
    expect(judgement.ok).toBe(true);
    expect(judgement.body?.citizenshipNumber).toBe('27017201234');
    expect(judgement.body?.vehicleNumber).toBe('SU1PA1111');
  });

  it('names every broken field at once', () => {
    const judgement = judgeCreateRiderForm(emptyRiderForm(), TODAY);
    expect(judgement.ok).toBe(false);
    expect(judgement.body).toBeNull();
    expect(judgement.errors).toEqual({
      addressText: 'addressRequired',
      pin: 'pinRequired',
      citizenshipNumber: 'citizenshipInvalid',
      licenseNumber: 'licenseInvalid',
      licenseExpiry: 'licenseExpiryFormat',
      vehicleNumber: 'vehicleNumberInvalid',
    });
  });

  it('judges address length, pin bounds and expiry verdicts', () => {
    expect(
      judgeCreateRiderForm(validForm({ addressText: 'x'.repeat(501) }), TODAY).errors.addressText,
    ).toBe('addressTooLong');
    expect(judgeCreateRiderForm(validForm({ latitude: '20' }), TODAY).errors.pin).toBe(
      'pinRequired',
    );
    expect(judgeCreateRiderForm(validForm({ longitude: '90' }), TODAY).errors.pin).toBe(
      'pinRequired',
    );
    expect(
      judgeCreateRiderForm(validForm({ licenseExpiry: '2020-01-01' }), TODAY).errors.licenseExpiry,
    ).toBe('licenseExpiryPast');
    expect(
      judgeCreateRiderForm(validForm({ licenseExpiry: '2060-01-01' }), TODAY).errors.licenseExpiry,
    ).toBe('licenseExpiryTooFar');
  });

  it('requires a unique frame number from bicycle riders, with its own message', () => {
    const blank = judgeCreateRiderForm(
      validForm({ vehicleType: 'bicycle', vehicleNumber: '  ' }),
      TODAY,
    );
    expect(blank.errors.vehicleNumber).toBe('vehicleNumberBicycleRequired');
    const framed = judgeCreateRiderForm(
      validForm({ vehicleType: 'bicycle', vehicleNumber: 'FRAME-9X' }),
      TODAY,
    );
    expect(framed.ok).toBe(true);
    expect(framed.body?.vehicleNumber).toBe('FRAME9X');
  });
});

describe('edit form judgement', () => {
  it('prefills non-secret fields and leaves identity numbers blank', () => {
    const values = riderFormFromProfile(profile());
    expect(values.citizenshipNumber).toBe('');
    expect(values.licenseNumber).toBe('');
    expect(values.vehicleNumber).toBe('SU1PA1111');
    expect(values.licenseExpiry).toBe('2030-01-15');
  });

  it('sends changed fields only; blank identity keeps the current number', () => {
    const current = profile();
    const values = { ...riderFormFromProfile(current), addressText: 'Kathmandu-5' };
    const judgement = judgeEditRiderForm(values, current, TODAY);
    expect(judgement.ok).toBe(true);
    expect(judgement.body).toEqual({ addressText: 'Kathmandu-5' });
    expect(judgement.resetsKyc).toBe(false);
  });

  it('reports no-change honestly instead of sending an empty PATCH', () => {
    const current = profile();
    const judgement = judgeEditRiderForm(riderFormFromProfile(current), current, TODAY);
    expect(judgement.ok).toBe(false);
    expect(judgement.body).toBeNull();
    expect(judgement.errors).toEqual({});
  });

  it('flags identity/vehicle/licence edits as KYC resets, pin moves as a pair', () => {
    const current = profile({ kycStatus: 'approved' });
    const identity = judgeEditRiderForm(
      { ...riderFormFromProfile(current), citizenshipNumber: '27-01-72-09999' },
      current,
      TODAY,
    );
    expect(identity.body).toEqual({ citizenshipNumber: '27017209999' });
    expect(identity.resetsKyc).toBe(true);

    const vehicle = judgeEditRiderForm(
      { ...riderFormFromProfile(current), vehicleType: 'scooter' },
      current,
      TODAY,
    );
    expect(vehicle.body).toEqual({ vehicleType: 'scooter' });
    expect(vehicle.resetsKyc).toBe(true);

    const pin = judgeEditRiderForm(
      { ...riderFormFromProfile(current), latitude: '28.7' },
      current,
      TODAY,
    );
    expect(pin.body).toEqual({ latitude: 28.7, longitude: 80.6 });
    expect(pin.resetsKyc).toBe(false);
  });

  it('still validates re-entered numbers and the expiry', () => {
    const current = profile();
    const bad = judgeEditRiderForm(
      { ...riderFormFromProfile(current), licenseNumber: 'x' },
      current,
      TODAY,
    );
    expect(bad.ok).toBe(false);
    expect(bad.errors.licenseNumber).toBe('licenseInvalid');
  });
});

describe('document checklist', () => {
  it('lists all six types with required flags and missing states', () => {
    const checklist = documentChecklist([]);
    expect(checklist.rows.map((row) => row.docType)).toEqual([
      'nid_front',
      'nid_back',
      'license',
      'vehicle_registration',
      'vehicle_photo',
      'selfie',
    ]);
    expect(checklist.rows.filter((row) => row.required).map((row) => row.docType)).toEqual([
      'nid_front',
      'license',
    ]);
    expect(checklist.missingRequired).toEqual(['nid_front', 'license']);
    expect(checklist.completeForApproval).toBe(false);
    expect(checklist.attachedCount).toBe(0);
  });

  it('mirrors the admin approval rule: required present, none rejected', () => {
    const pending = documentChecklist([doc('nid_front'), doc('license')]);
    expect(pending.completeForApproval).toBe(true); // pending does not block

    const rejected = documentChecklist([doc('nid_front', 'rejected'), doc('license', 'approved')]);
    expect(rejected.rejectedRequired).toEqual(['nid_front']);
    expect(rejected.completeForApproval).toBe(false);

    const optionalOnly = documentChecklist([doc('selfie'), doc('nid_back')]);
    expect(optionalOnly.missingRequired).toEqual(['nid_front', 'license']);
    expect(optionalOnly.completeForApproval).toBe(false);
  });

  it('judges picked documents against the grant rules', () => {
    expect(judgeRiderDocument({ type: 'image/jpeg', size: 1024 })).toBe(true);
    expect(judgeRiderDocument({ type: 'application/pdf', size: 1024 })).toBe(true);
    expect(judgeRiderDocument({ type: 'image/gif', size: 1024 })).toBe(false);
    expect(judgeRiderDocument({ type: null, size: 1024 })).toBe(false);
    expect(judgeRiderDocument({ type: 'image/png', size: null })).toBe(false);
    expect(judgeRiderDocument({ type: 'image/png', size: 0 })).toBe(false);
    expect(judgeRiderDocument({ type: 'image/png', size: 11 * 1024 * 1024 })).toBe(false);
  });
});

describe('status gate', () => {
  it('routes every profile state to its home', () => {
    expect(riderGate(null)).toBe('onboarding');
    expect(riderGate(profile())).toBe('pending-documents');
    expect(riderGate(profile({ documents: [doc('nid_front'), doc('license')] }))).toBe(
      'pending-review',
    );
    expect(riderGate(profile({ kycStatus: 'rejected', kycRejectionReason: 'Blurry' }))).toBe(
      'rejected',
    );
    expect(riderGate(profile({ kycStatus: 'expired' }))).toBe('expired');
    expect(riderGate(profile({ kycStatus: 'approved' }))).toBe('approved');
  });

  it('polls only while pending', () => {
    expect(shouldPollRiderStatus('pending-review')).toBe(true);
    expect(shouldPollRiderStatus('pending-documents')).toBe(true);
    expect(shouldPollRiderStatus('approved')).toBe(false);
    expect(shouldPollRiderStatus('rejected')).toBe(false);
    expect(shouldPollRiderStatus('onboarding')).toBe(false);
  });
});

describe('availability decision', () => {
  it('unlocks online only for approved, un-lapsed, non-busy riders', () => {
    expect(availabilityAction(profile({ kycStatus: 'approved' }), TODAY)).toEqual({
      kind: 'go-online',
    });
    expect(availabilityAction(profile(), TODAY)).toEqual({
      kind: 'blocked',
      reason: 'not-approved',
    });
    expect(
      availabilityAction(profile({ kycStatus: 'approved', licenseExpiry: TODAY }), TODAY),
    ).toEqual({ kind: 'blocked', reason: 'licence-lapsed' });
    expect(availabilityAction(profile({ kycStatus: 'approved', status: 'busy' }), TODAY)).toEqual({
      kind: 'blocked',
      reason: 'busy',
    });
  });

  it('always allows going offline, even if KYC was revoked mid-shift', () => {
    expect(availabilityAction(profile({ kycStatus: 'rejected', status: 'online' }), TODAY)).toEqual(
      { kind: 'go-offline' },
    );
  });

  it('merges availability answers and builds the online body', () => {
    const merged = applyAvailability(profile({ kycStatus: 'approved' }), {
      status: 'online',
      kycStatus: 'approved',
      latitude: 28.6833,
      longitude: 80.6,
      locationUpdatedAt: '2026-12-14T00:00:00.000Z',
    });
    expect(merged.status).toBe('online');
    expect(onlineBody({ latitude: 28.6833, longitude: 80.6 })).toEqual({
      latitude: 28.6833,
      longitude: 80.6,
    });
    expect(onlineBody({ latitude: 20, longitude: 80.6 })).toEqual({});
    expect(onlineBody(null)).toEqual({});
  });
});

describe('server error field mapping', () => {
  it('lands taken-number conflicts under their own fields', () => {
    expect(conflictFieldForCode('CITIZENSHIP_TAKEN')).toBe('citizenshipNumber');
    expect(conflictFieldForCode('DRIVING_LICENSE_TAKEN')).toBe('licenseNumber');
    expect(conflictFieldForCode('VEHICLE_NUMBER_TAKEN')).toBe('vehicleNumber');
    expect(conflictFieldForCode('VALIDATION_ERROR')).toBeNull();
    expect(formFieldForServerField('latitude')).toBe('pin');
    expect(formFieldForServerField('licenseExpiry')).toBe('licenseExpiry');
    expect(formFieldForServerField('vehicleType')).toBeNull();
  });
});

describe('document upload flow', () => {
  const document = {
    uri: 'file:///tmp/nid.jpg',
    type: 'image/jpeg' as const,
    size: 2048,
    fileName: 'nid.jpg',
  };

  it('runs grant → PUT → confirm → attach with the session on the API target', async () => {
    const stages: string[] = [];
    const putBytes = vi.fn(async () => undefined);
    const attachDocument = vi.fn(async () => profile({ documents: [doc('nid_front')] }));
    const saved = await uploadRiderDocumentWith('nid_front', document, {
      createUpload: vi.fn(async (body) => {
        expect(body).toEqual({
          purpose: 'rider_document',
          contentType: 'image/jpeg',
          sizeBytes: 2048,
        });
        return {
          uploadId: '33333333-3333-4333-8333-333333333333',
          uploadUrl: '/api/v1/me/uploads/33333333-3333-4333-8333-333333333333/content',
          method: 'PUT' as const,
          headers: { 'content-type': 'image/jpeg' },
          purpose: 'rider_document' as const,
          contentType: 'image/jpeg' as const,
          sizeBytes: 2048,
          status: 'pending' as const,
          fileKey: 'rider_document/x.jpg',
          expiresAt: '2026-12-14T01:00:00.000Z',
        };
      }),
      confirmUpload: vi.fn(async (uploadId) => ({ uploadId })),
      attachDocument,
      putBytes,
      apiBaseUrl: 'http://localhost:4000',
      getAccessToken: () => 'test-token',
      onStage: (stage) => stages.push(stage),
    });
    expect(stages).toEqual(['grant', 'upload', 'confirm', 'attach']);
    expect(putBytes).toHaveBeenCalledWith({
      url: 'http://localhost:4000/api/v1/me/uploads/33333333-3333-4333-8333-333333333333/content',
      headers: { 'content-type': 'image/jpeg', Authorization: 'Bearer test-token' },
      photoUri: 'file:///tmp/nid.jpg',
    });
    expect(attachDocument).toHaveBeenCalledWith(
      'nid_front',
      '33333333-3333-4333-8333-333333333333',
    );
    expect(saved.documents).toHaveLength(1);
  });

  it('never sends the session to a presigned target', async () => {
    const putBytes = vi.fn(
      async (_input: { url: string; headers: Record<string, string>; photoUri: string }) =>
        undefined,
    );
    await uploadRiderDocumentWith('license', document, {
      createUpload: vi.fn(async () => ({
        uploadId: '44444444-4444-4444-8444-444444444444',
        uploadUrl: 'https://storage.example.com/key?signature=abc',
        method: 'PUT' as const,
        headers: {},
        purpose: 'rider_document' as const,
        contentType: 'image/jpeg' as const,
        sizeBytes: 2048,
        status: 'pending' as const,
        fileKey: 'rider_document/x.jpg',
        expiresAt: '2026-12-14T01:00:00.000Z',
      })),
      confirmUpload: vi.fn(async (uploadId) => ({ uploadId })),
      attachDocument: vi.fn(async () => profile()),
      putBytes,
      apiBaseUrl: 'http://localhost:4000',
      getAccessToken: () => 'test-token',
    });
    const headers = putBytes.mock.calls[0]?.[0].headers ?? {};
    expect(headers.Authorization).toBeUndefined();
  });
});

describe('strings', () => {
  it('renders the new rider keys in both locales', () => {
    const en = createTranslator('en');
    const ne = createTranslator('ne');
    for (const key of [
      'mobile.riderOnboardingTitle',
      'mobile.riderDocumentsTitle',
      'mobile.riderStatusPendingTitle',
      'mobile.riderStatusRejectedTitle',
      'mobile.riderOnlineNeedsApproval',
      'mobile.riderEarningsTitle',
      'mobile.riderVehicleNumberBicycleRequired',
    ]) {
      expect(en(key)).not.toBe(key);
      expect(ne(key)).not.toBe(key);
      expect(ne(key)).not.toBe(en(key));
    }
    expect(en('mobile.riderCurrentMasked', { masked: '****1234' })).toContain('****1234');
  });
});
