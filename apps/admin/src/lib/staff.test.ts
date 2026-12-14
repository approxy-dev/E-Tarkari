import { dictionaries } from '@etarkari/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  STAFF_ROLES,
  STAFF_USER_STATUSES,
  buildCreateStaffBody,
  canManageStaff,
  canViewStaff,
  createdStaffGuidance,
  emptyStaffDraft,
  mapStaffServerErrors,
  otherStaffRole,
  sortStaff,
  staffCounts,
  staffStatusTone,
  validateStaffDraft,
  type StaffMember,
} from './staff';

const member = (overrides: Partial<StaffMember>): StaffMember => ({
  userId: 'user-1',
  fullName: 'Sita Sharma',
  phone: '+9779812345678',
  role: 'staff',
  userStatus: 'active',
  createdAt: '2026-12-14T00:00:00.000Z',
  ...overrides,
});

describe('staff permission mirror (T3.03: owner writes, manager reads)', () => {
  it('only the owner may create, re-role or remove', () => {
    expect(canManageStaff('owner')).toBe(true);
    expect(canManageStaff('manager')).toBe(false);
    expect(canManageStaff('staff')).toBe(false);
    expect(canManageStaff('admin')).toBe(false);
    expect(canManageStaff(null)).toBe(false);
  });

  it('owner and manager may list; plain staff and admin may not', () => {
    expect(canViewStaff('owner')).toBe(true);
    expect(canViewStaff('manager')).toBe(true);
    expect(canViewStaff('staff')).toBe(false);
    expect(canViewStaff('admin')).toBe(false);
    expect(canViewStaff(null)).toBe(false);
  });

  it('flips roles both ways', () => {
    expect(otherStaffRole('manager')).toBe('staff');
    expect(otherStaffRole('staff')).toBe('manager');
  });
});

describe('validateStaffDraft mirrors CreateStoreStaffBodySchema', () => {
  it('accepts a plain staff draft and a manager draft', () => {
    expect(
      validateStaffDraft({ fullName: 'Sita Sharma', phone: '9812345678', role: 'staff' }),
    ).toEqual({});
    expect(
      validateStaffDraft({ fullName: ' Ram ', phone: '+977 981-234-5678', role: 'manager' }),
    ).toEqual({});
  });

  it('accepts Devanagari digits in the phone', () => {
    expect(validateStaffDraft({ fullName: 'Sita', phone: '९८१२३४५६७८', role: 'staff' })).toEqual(
      {},
    );
  });

  it('requires a name and caps it at the API 255', () => {
    expect(validateStaffDraft({ ...emptyStaffDraft(), phone: '9812345678' }).fullName).toBe(
      'nameRequired',
    );
    expect(
      validateStaffDraft({ fullName: '   ', phone: '9812345678', role: 'staff' }).fullName,
    ).toBe('nameRequired');
    expect(
      validateStaffDraft({ fullName: 'x'.repeat(256), phone: '9812345678', role: 'staff' })
        .fullName,
    ).toBe('nameTooLong');
    expect(
      validateStaffDraft({ fullName: 'x'.repeat(255), phone: '9812345678', role: 'staff' }),
    ).toEqual({});
  });

  it('requires a valid Nepali mobile', () => {
    expect(validateStaffDraft({ fullName: 'Sita', phone: '', role: 'staff' }).phone).toBe(
      'phoneRequired',
    );
    expect(validateStaffDraft({ fullName: 'Sita', phone: '12345', role: 'staff' }).phone).toBe(
      'phoneInvalid',
    );
    expect(
      validateStaffDraft({ fullName: 'Sita', phone: '+14155552671', role: 'staff' }).phone,
    ).toBe('phoneInvalid');
  });

  it('refuses a phone already on this store staff, in any spelling', () => {
    const existing = [member({})];
    expect(
      validateStaffDraft({ fullName: 'Other', phone: '9812345678', role: 'manager' }, existing)
        .phone,
    ).toBe('phoneAlreadyStaff');
    expect(
      validateStaffDraft({ fullName: 'Other', phone: '९८१२३४५६७८', role: 'staff' }, existing).phone,
    ).toBe('phoneAlreadyStaff');
    expect(
      validateStaffDraft({ fullName: 'Other', phone: '9812345679', role: 'staff' }, existing),
    ).toEqual({});
  });

  it('refuses a role outside manager/staff', () => {
    const draft = { fullName: 'Sita', phone: '9812345678', role: 'owner' as never };
    expect(validateStaffDraft(draft).role).toBe('roleInvalid');
  });
});

describe('buildCreateStaffBody', () => {
  it('trims the name and normalises the phone to E.164', () => {
    expect(
      buildCreateStaffBody({ fullName: '  Sita Sharma ', phone: '981-234-5678', role: 'manager' }),
    ).toEqual({ fullName: 'Sita Sharma', phone: '+9779812345678', role: 'manager' });
  });

  it('never sends a password or email the API does not accept', () => {
    const body = buildCreateStaffBody({ fullName: 'Sita', phone: '9812345678', role: 'staff' });
    expect(Object.keys(body).sort()).toEqual(['fullName', 'phone', 'role']);
  });
});

describe('mapStaffServerErrors', () => {
  it('maps provisioning conflicts onto the phone field', () => {
    expect(mapStaffServerErrors({ code: 'STORE_STAFF_EXISTS', fields: [] })).toEqual({
      phone: 'phoneAlreadyStaff',
    });
    expect(mapStaffServerErrors({ code: 'ROLE_MISMATCH', fields: [] })).toEqual({
      phone: 'phoneRoleMismatch',
    });
    expect(mapStaffServerErrors({ code: 'ACCOUNT_STATUS_CONFLICT', fields: [] })).toEqual({
      phone: 'phoneAccountUnavailable',
    });
    expect(mapStaffServerErrors({ code: 'PHONE_TAKEN', fields: [] })).toEqual({
      phone: 'phoneTaken',
    });
  });

  it('maps validation fields by name and rule', () => {
    expect(
      mapStaffServerErrors({
        code: 'VALIDATION_ERROR',
        fields: [
          { field: 'phone', rule: 'phone_invalid' },
          { field: 'fullName', rule: 'too_big' },
          { field: 'role', rule: 'invalid_value' },
        ],
      }),
    ).toEqual({ phone: 'phoneInvalid', fullName: 'nameTooLong', role: 'roleInvalid' });
    expect(
      mapStaffServerErrors({
        code: 'VALIDATION_ERROR',
        fields: [{ field: 'phone', rule: 'phone_required' }],
      }),
    ).toEqual({ phone: 'phoneRequired' });
  });

  it('leaves unknown errors to the banner', () => {
    expect(mapStaffServerErrors({ code: 'FORBIDDEN', fields: [] })).toEqual({});
  });
});

describe('list presentation', () => {
  const members = [
    member({ userId: 's2', fullName: 'Bina', role: 'staff', createdAt: '2026-12-02T00:00:00Z' }),
    member({ userId: 'm2', fullName: 'Dipak', role: 'manager', createdAt: '2026-12-03T00:00:00Z' }),
    member({ userId: 's1', fullName: 'Anita', role: 'staff', createdAt: '2026-12-01T00:00:00Z' }),
    member({
      userId: 'm1',
      fullName: 'Chandra',
      role: 'manager',
      createdAt: '2026-12-01T00:00:00Z',
    }),
  ];

  it('sorts managers first, then oldest membership, without mutating', () => {
    const sorted = sortStaff(members);
    expect(sorted.map((entry) => entry.userId)).toEqual(['m1', 'm2', 's1', 's2']);
    expect(members[0]?.userId).toBe('s2');
  });

  it('counts by role', () => {
    expect(staffCounts(members)).toEqual({ total: 4, managers: 2, staff: 2 });
    expect(staffCounts([])).toEqual({ total: 0, managers: 0, staff: 0 });
  });

  it('tones every account status', () => {
    expect(staffStatusTone('active')).toBe('ok');
    expect(staffStatusTone('pending_verification')).toBe('warn');
    expect(staffStatusTone('suspended')).toBe('danger');
    expect(staffStatusTone('deleted')).toBe('muted');
  });
});

describe('createdStaffGuidance', () => {
  it('new accounts get first-login steps, reused accounts sign in as-is', () => {
    expect(createdStaffGuidance(true)).toBe('newAccount');
    expect(createdStaffGuidance(false)).toBe('existingAccount');
    expect(createdStaffGuidance(undefined)).toBe('existingAccount');
  });
});

describe('staff i18n coverage en+ne', () => {
  it('has every validation, status and role-help key in both locales', () => {
    const validationKeys = [
      'nameRequired',
      'nameTooLong',
      'phoneRequired',
      'phoneInvalid',
      'phoneAlreadyStaff',
      'phoneRoleMismatch',
      'phoneAccountUnavailable',
      'phoneTaken',
      'roleInvalid',
    ] as const;
    for (const dictionary of [dictionaries.en, dictionaries.ne]) {
      for (const key of validationKeys) {
        expect(dictionary.console.staff.validation[key]).toBeTruthy();
      }
      for (const status of STAFF_USER_STATUSES) {
        expect(dictionary.console.staff.status[status]).toBeTruthy();
      }
      for (const role of STAFF_ROLES) {
        expect(dictionary.console.staff.roleHelp[role]).toBeTruthy();
        expect(dictionary.console.roles[role]).toBeTruthy();
      }
      expect(dictionary.console.auth.firstTimeStaff).toBeTruthy();
      expect(dictionary.console.dashboard.staffStartHelp).toBeTruthy();
    }
  });
});
