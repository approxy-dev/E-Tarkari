import type { ApiSchema } from '@etarkari/shared/api-types';
import { hasNotificationTemplate, renderNotification } from '@etarkari/shared/i18n';
import { normalizeCodeInput, type ConsoleRole } from './auth';
import type { Locale } from './i18n';
import { canAccessSection, sectionById, type StoreMembershipRole } from './nav';

/**
 * Notifications inbox + profile & security logic: the pure rules
 * behind the two shared console sections, kept out of the components
 * so they mirror the API (`GET /me/notifications` keyset inbox,
 * `GET/PATCH /me`, `POST /auth/console/password/change`, TOTP
 * enroll/rotate) and are unit-tested without a DOM.
 *
 * MFA status honesty: neither `ProfileResponse` nor the auth user
 * carries an MFA-enabled flag, so the console cannot read the real
 * status back. What it knows is the policy — admins must enroll
 * before a session exists, store roles may opt in — and the enroll
 * endpoint itself arbitrates: a start with no proof succeeds only
 * when no factor is enabled, and rotating an enabled factor demands
 * the password plus a current code or recovery code. The profile
 * screen therefore offers both entries and lets the API refuse the
 * wrong one, instead of inventing a status it cannot see.
 */

export type NotificationItem = ApiSchema<'NotificationItem'>;
export type Profile = ApiSchema<'ProfileResponse'>;
export type UpdateProfileBody = ApiSchema<'UpdateProfileBody'>;
export type TotpEnrollStartBody = ApiSchema<'TotpEnrollStartBody'>;

// ---- notifications ---------------------------------------------------------------

export type InboxFilter = 'all' | 'unread';

export const NOTIFICATIONS_PAGE_SIZE = 20;

/** Keyset query for one inbox page; the cursor is opaque, never built here. */
export function buildNotificationsQuery(
  filter: InboxFilter,
  cursor: string | null,
  limit: number = NOTIFICATIONS_PAGE_SIZE,
): { limit: number; unread?: 'true'; cursor?: string } {
  return {
    limit,
    ...(filter === 'unread' ? { unread: 'true' as const } : {}),
    ...(cursor === null ? {} : { cursor }),
  };
}

/**
 * Title/body in the *current* locale: re-rendered from
 * `templateKey + params` when the template is known (the API stores
 * both for exactly this), else the snapshot rendered in the
 * recipient's language at enqueue. A re-render whose params are
 * missing would leak `{placeholder}` text, so that falls back to
 * the snapshot too.
 */
export function notificationText(
  item: NotificationItem,
  locale: Locale,
): { title: string; body: string | null } {
  if (item.templateKey !== null && hasNotificationTemplate(item.templateKey)) {
    const rendered = renderNotification(item.templateKey, item.params, locale);
    if (!rendered.title.includes('{') && !rendered.body.includes('{')) {
      return { title: rendered.title, body: rendered.body };
    }
  }
  return { title: item.title, body: item.body };
}

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Console deep link from the `data` payload (ids only, allowlisted
 * server-side). Only sections this caller may actually open are
 * linked — an admin gets no `/orders/...` (store operations), plain
 * staff get no `/settlements` — and the one id that becomes a path
 * segment is UUID-checked first, so payload data can never mint an
 * arbitrary path. Section links carry no id: those screens have no
 * per-entity route to land on.
 */
export function notificationHref(
  item: NotificationItem,
  role: ConsoleRole,
  membership: StoreMembershipRole | null,
): string | null {
  const data = item.data;
  const sectionHref = (sectionId: string): string | null => {
    const section = sectionById(sectionId);
    return section !== null && canAccessSection(section, role, membership) ? `/${sectionId}` : null;
  };

  const orderId = data.orderId ?? (data.entityType === 'order' ? data.entityId : undefined);
  if (orderId !== undefined && UUID_SEGMENT.test(orderId) && role !== 'admin') {
    return `/orders/${orderId}`;
  }
  if (data.offerId !== undefined || data.entityType === 'offer') {
    return sectionHref('offers');
  }
  if (data.settlementId !== undefined || data.entityType === 'settlement') {
    return sectionHref('settlements');
  }
  if (data.payoutId !== undefined || data.entityType === 'payout') {
    return sectionHref('payouts');
  }
  if (data.refundId !== undefined || data.entityType === 'refund') {
    return sectionHref('refunds');
  }
  if (data.riderId !== undefined || data.entityType === 'rider') {
    return sectionHref('kyc');
  }
  if (data.productId !== undefined || data.entityType === 'product') {
    return sectionHref('inventory');
  }
  if (data.storeId !== undefined || data.entityType === 'store') {
    return role === 'admin' ? sectionHref('stores') : sectionHref('store-settings');
  }
  return null;
}

/** Appends a keyset inbox page, deduped by notification id. */
export function mergeNotificationsPage(
  current: readonly NotificationItem[],
  page: readonly NotificationItem[],
): NotificationItem[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...page.filter((item) => !seen.has(item.id))];
}

/**
 * The list after one row was marked read: in the unread-only view
 * the row leaves; in All it stays, replaced by the API's answer
 * (which carries the first `readAt`, even on an idempotent repeat).
 */
export function applyMarkRead(
  items: readonly NotificationItem[],
  updated: NotificationItem,
  filter: InboxFilter,
): NotificationItem[] {
  if (filter === 'unread') return items.filter((item) => item.id !== updated.id);
  return items.map((item) => (item.id === updated.id ? updated : item));
}

/** The list after read-all: every loaded row reads as read. */
export function applyMarkAllRead(
  items: readonly NotificationItem[],
  readAt: string,
): NotificationItem[] {
  return items.map((item) => (item.readAt === null ? { ...item, readAt } : item));
}

/** Unread count after marking one read (never below zero; null stays unknown). */
export function unreadAfterMarkRead(count: number | null, wasUnread: boolean): number | null {
  if (count === null) return null;
  return wasUnread ? Math.max(0, count - 1) : count;
}

// ---- profile ---------------------------------------------------------------------

export interface ProfileDraft {
  fullName: string;
  /** Empty clears the email (`null` on the wire). */
  email: string;
  preferredLanguage: Locale;
}

export type ProfileUpdateError = 'nameTooShort' | 'nameTooLong' | 'emailInvalid' | 'noChanges';

export type ProfileUpdateResult =
  { body: UpdateProfileBody; error: null } | { body: null; error: ProfileUpdateError };

/**
 * The PATCH body for a profile edit: only fields that actually
 * changed (the API requires at least one), validated against its
 * bounds (name 2–100, email shape/length). Email compares
 * case-insensitively because the API stores it lowercased, so
 * re-casing alone is not a change worth a write — and a language
 * change rides the same PATCH as the name.
 */
export function buildProfileUpdate(profile: Profile, draft: ProfileDraft): ProfileUpdateResult {
  const fullName = draft.fullName.trim();
  if (fullName.length < 2) return { body: null, error: 'nameTooShort' };
  if (fullName.length > 100) return { body: null, error: 'nameTooLong' };
  const email = draft.email.trim();
  if (email !== '' && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { body: null, error: 'emailInvalid' };
  }

  const body: UpdateProfileBody = {};
  if (fullName !== profile.fullName) body.fullName = fullName;
  const currentEmail = profile.email ?? '';
  if (email.toLowerCase() !== currentEmail.toLowerCase()) {
    body.email = email === '' ? null : email;
  }
  if (draft.preferredLanguage !== profile.preferredLanguage) {
    body.preferredLanguage = draft.preferredLanguage;
  }
  if (Object.keys(body).length === 0) return { body: null, error: 'noChanges' };
  return { body, error: null };
}

// ---- password change ---------------------------------------------------------------

export type PasswordChangeError =
  'currentRequired' | 'newTooShort' | 'newTooLong' | 'mismatch' | 'sameAsCurrent';

/**
 * Client-side shape of a password change, mirroring the API policy
 * bounds (10–128) so the obvious failures never leave the browser.
 * The rest of the policy (common password, phone containment,
 * repeated/sequential runs) is the API's to judge; its 422 field
 * rules render through `fieldErrorKey`.
 */
export function validatePasswordChange(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string,
): PasswordChangeError | null {
  if (currentPassword === '') return 'currentRequired';
  if (newPassword.length < 10) return 'newTooShort';
  if (newPassword.length > 128) return 'newTooLong';
  if (newPassword !== confirmPassword) return 'mismatch';
  if (newPassword === currentPassword) return 'sameAsCurrent';
  return null;
}

// ---- MFA enroll / rotate -----------------------------------------------------------

/**
 * What the console can honestly say about MFA for a role: admins
 * cannot hold a session without an enabled factor (`required`);
 * for store roles the API exposes no status, so it is `unknown`
 * until an enroll start answers.
 */
export function mfaRequirement(role: ConsoleRole): 'required' | 'optional-unknown' {
  return role === 'admin' ? 'required' : 'optional-unknown';
}

export interface MfaStartDraft {
  /** True when replacing an already-enabled factor (proof required). */
  rotating: boolean;
  password: string;
  /** Current authenticator code, as typed (Devanagari digits accepted). */
  code: string;
  /** One unused recovery code, used instead of `code` when non-empty. */
  recoveryCode: string;
  useRecoveryCode: boolean;
}

export type MfaStartError = 'passwordRequired' | 'codeInvalid' | 'recoveryRequired';

export type MfaStartResult =
  { body: TotpEnrollStartBody; error: null } | { body: null; error: MfaStartError };

/**
 * The enroll-start body. First-time enrollment sends no proof (the
 * API ignores proof when no factor is enabled, but collecting a
 * password the server never checks would be theatre). Rotation
 * sends the password plus exactly one current-factor proof — a
 * TOTP code (normalised, six digits) or one recovery code, which
 * the API consumes.
 */
export function buildMfaStartBody(draft: MfaStartDraft): MfaStartResult {
  if (!draft.rotating) return { body: {}, error: null };
  if (draft.password === '') return { body: null, error: 'passwordRequired' };
  if (draft.useRecoveryCode) {
    const recoveryCode = draft.recoveryCode.trim();
    if (recoveryCode === '') return { body: null, error: 'recoveryRequired' };
    return { body: { password: draft.password, recoveryCode }, error: null };
  }
  const code = normalizeCodeInput(draft.code);
  if (code === null) return { body: null, error: 'codeInvalid' };
  return { body: { password: draft.password, code }, error: null };
}
