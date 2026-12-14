import type { ApiSchema } from '@etarkari/shared/api-types';
import { normalizePhoneInput } from './auth';
import type { StoreMembershipRole } from './nav';

/**
 * Staff management logic (T9.06): the pure half of the staff screen,
 * kept out of the component so validation mirrors the API rules
 * (T3.03 provisioning, ADR 0015) and is unit-tested without a DOM.
 *
 * Role mirror (checked against `stores.controller.ts` + service):
 *   - `GET /stores/{id}/staff` admits owner and store_staff at the
 *     guard, but the service answers plain staff 403 — only the owner
 *     and managers of that store may list staff. The platform admin
 *     is not in the guard's role list at all (403), so the console
 *     section is store-audience only, never an admin variant.
 *   - `POST`/`PATCH`/`DELETE …/staff` are owner-only: a manager sees
 *     the list read-only and neither manager nor plain staff may
 *     create, re-role or remove anyone.
 *
 * Provisioning (ADR 0015 / T3.03): there is no temporary password.
 * A new phone creates a passwordless `store_staff` account; first
 * login is the `reset_password` SMS-code flow (set a password), then
 * ordinary console password login. An existing `store_staff` account
 * is reused (one person may staff several stores) and keeps its
 * password; a phone belonging to any other role is 409
 * `ROLE_MISMATCH`, an inactive staff account 409
 * `ACCOUNT_STATUS_CONFLICT`, and someone already on this store's
 * staff 409 `STORE_STAFF_EXISTS`. Removal deletes only the
 * membership row: the account, its password and its history survive,
 * access to this store ends immediately, and the owner can re-add
 * the same phone later. The owner is never a staff row, so there is
 * no self-removal or owner-removal case to guard in the UI.
 *
 * `userStatus` is the account status, not a first-login flag: a
 * freshly provisioned account is already `active` before its owner
 * has set a password, and the wire carries no has-password field, so
 * "pending first login" cannot be shown honestly (phase9-notes §6).
 * `userCreated` on the create response is the one place new-vs-reused
 * is known, and it drives the guidance the owner is shown.
 */

export type StaffMember = ApiSchema<'StoreStaffResponse'>;
export type CreateStaffBody = ApiSchema<'CreateStoreStaffBody'>;
export type StaffRole = StaffMember['role'];
export type StaffUserStatus = StaffMember['userStatus'];

export const STAFF_ROLES: readonly StaffRole[] = ['manager', 'staff'];
export const STAFF_USER_STATUSES: readonly StaffUserStatus[] = [
  'pending_verification',
  'active',
  'suspended',
  'deleted',
];

/** API cap on the staff full name (`CreateStoreStaffBodySchema`). */
export const STAFF_NAME_MAX_LENGTH = 255;

// ---- permissions (mirror the API; hiding is UX, the API re-checks) ----

/** Staff list: the store's owner or a manager; plain staff answer 403. */
export function canViewStaff(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner' || membership === 'manager';
}

/** Create / re-role / remove: the store's owner only, never a manager. */
export function canManageStaff(membership: StoreMembershipRole | null): boolean {
  return membership === 'owner';
}

/** The role a member moves to when their standing is flipped. */
export function otherStaffRole(role: StaffRole): StaffRole {
  return role === 'manager' ? 'staff' : 'manager';
}

// ---- create draft -----------------------------------------------------------

export interface StaffDraft {
  fullName: string;
  phone: string;
  role: StaffRole;
}

export function emptyStaffDraft(): StaffDraft {
  return { fullName: '', phone: '', role: 'staff' };
}

/** Dictionary suffixes under `console.staff.validation.*`. */
export type StaffFieldErrorKey =
  | 'nameRequired'
  | 'nameTooLong'
  | 'phoneRequired'
  | 'phoneInvalid'
  | 'phoneAlreadyStaff'
  | 'phoneRoleMismatch'
  | 'phoneAccountUnavailable'
  | 'phoneTaken'
  | 'roleInvalid';

export type StaffFieldErrors = Partial<Record<keyof StaffDraft, StaffFieldErrorKey>>;

/**
 * Client validation mirroring `CreateStoreStaffBodySchema`: name
 * trimmed 1–255, phone a Nepali mobile in any accepted spelling
 * (Devanagari digits included, via the auth normaliser), role one of
 * manager/staff. When the current list is known, a phone already on
 * this store's staff is refused here with the same message the
 * server's `STORE_STAFF_EXISTS` maps to, instead of a round trip.
 */
export function validateStaffDraft(
  draft: StaffDraft,
  existing: readonly StaffMember[] = [],
): StaffFieldErrors {
  const errors: StaffFieldErrors = {};
  const name = draft.fullName.trim();
  if (name === '') errors.fullName = 'nameRequired';
  else if (name.length > STAFF_NAME_MAX_LENGTH) errors.fullName = 'nameTooLong';

  if (draft.phone.trim() === '') {
    errors.phone = 'phoneRequired';
  } else {
    const normalized = normalizePhoneInput(draft.phone);
    if (normalized === null) errors.phone = 'phoneInvalid';
    else if (existing.some((member) => member.phone === normalized)) {
      errors.phone = 'phoneAlreadyStaff';
    }
  }

  if (!STAFF_ROLES.includes(draft.role)) errors.role = 'roleInvalid';
  return errors;
}

/** The exact create body; call only after {@link validateStaffDraft} passes. */
export function buildCreateStaffBody(draft: StaffDraft): CreateStaffBody {
  const phone = normalizePhoneInput(draft.phone);
  if (phone === null) throw new Error('buildCreateStaffBody: unvalidated phone');
  return { fullName: draft.fullName.trim(), phone, role: draft.role };
}

// ---- server error mapping -----------------------------------------------------

/** Structural slice of a rendered API error (see `lib/errors`). */
export interface StaffServerError {
  code: string;
  fields: readonly { field: string; rule: string }[];
}

/**
 * Conflict codes from provisioning, mapped onto the phone field they
 * are about, so the owner fixes the number rather than reading a
 * generic banner. The banner still shows the localised code message.
 */
const STAFF_CODE_FIELD_KEYS: Record<string, StaffFieldErrorKey> = {
  STORE_STAFF_EXISTS: 'phoneAlreadyStaff',
  ROLE_MISMATCH: 'phoneRoleMismatch',
  ACCOUNT_STATUS_CONFLICT: 'phoneAccountUnavailable',
  PHONE_TAKEN: 'phoneTaken',
};

export function mapStaffServerErrors(error: StaffServerError): StaffFieldErrors {
  const mapped: StaffFieldErrors = {};
  const codeKey = STAFF_CODE_FIELD_KEYS[error.code];
  if (codeKey !== undefined) mapped.phone = codeKey;
  for (const field of error.fields) {
    if (field.field === 'phone') {
      mapped.phone = field.rule === 'phone_required' ? 'phoneRequired' : 'phoneInvalid';
    } else if (field.field === 'fullName') {
      mapped.fullName = field.rule === 'too_big' ? 'nameTooLong' : 'nameRequired';
    } else if (field.field === 'role') {
      mapped.role = 'roleInvalid';
    }
  }
  return mapped;
}

// ---- list presentation ----------------------------------------------------------

const ROLE_RANK: Record<StaffRole, number> = { manager: 0, staff: 1 };

/**
 * Managers first (they carry money/staff-list standing), then plain
 * staff; oldest membership first within a role, matching the API's
 * order, with name as the deterministic tiebreak. Returns a copy.
 */
export function sortStaff(members: readonly StaffMember[]): StaffMember[] {
  return [...members].sort((a, b) => {
    if (ROLE_RANK[a.role] !== ROLE_RANK[b.role]) return ROLE_RANK[a.role] - ROLE_RANK[b.role];
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.fullName.localeCompare(b.fullName);
  });
}

export interface StaffCounts {
  total: number;
  managers: number;
  staff: number;
}

export function staffCounts(members: readonly StaffMember[]): StaffCounts {
  const managers = members.filter((member) => member.role === 'manager').length;
  return { total: members.length, managers, staff: members.length - managers };
}

/** Badge tone per account status; the label always names the state. */
export function staffStatusTone(status: StaffUserStatus): 'ok' | 'warn' | 'danger' | 'muted' {
  switch (status) {
    case 'active':
      return 'ok';
    case 'pending_verification':
      return 'warn';
    case 'suspended':
      return 'danger';
    case 'deleted':
      return 'muted';
  }
}

/**
 * Which first-login guidance the create response calls for: a brand
 * new account has no password yet (reset-code flow first), a reused
 * account signs in with the password it already has. Anything other
 * than an explicit `true` is treated as reused — the safe wording
 * never tells an existing user to expect a first-login reset.
 */
export function createdStaffGuidance(
  userCreated: boolean | undefined,
): 'newAccount' | 'existingAccount' {
  return userCreated === true ? 'newAccount' : 'existingAccount';
}
