import { apiRequest } from './api';

/**
 * Rider two-stage deletion (Boss policy, 2026-12-26), admin side.
 *
 * Stage one: a rider requests deletion (never self-deletes), an
 * admin approves — or moves an active rider directly — into
 * Temporary Deleted. There the rider cannot receive rides, be
 * assigned, or choose packages (server-enforced), and an admin
 * can Restore the account. A working/active/reserved rider
 * cannot move to Temporary Deleted.
 *
 * Stage two: ONLY from Temporary Deleted can an admin
 * permanently delete, and that stays blocked while COD cash
 * remains with the rider, the rider is working, or
 * earnings/payouts are unpaid. There is no direct permanent
 * delete on an active rider.
 *
 * Temporary deactivation (PATCH status suspended/active) is a
 * separate, reversible stopgap.
 *
 * The contract landed ahead of its generated OpenAPI operations,
 * so these are local typed wrappers over {@link apiRequest}:
 *   GET  /admin/rider-deletion-requests?status=pending
 *   POST /admin/rider-deletion-requests/:id/approve   (→ Temporary Deleted)
 *   POST /admin/rider-deletion-requests/:id/reject    { reason }
 *   GET  /admin/temporary-deleted-riders
 *   POST /admin/users/:id/temporary-delete
 *   POST /admin/users/:id/restore-temporary-delete
 *   POST /admin/users/:id/permanent-delete
 * Once the operations are generated, swap the bodies for
 * `getApiClient().operations.*` and delete this note.
 */

/** One server-named reason deletion (or the move) cannot proceed. */
export interface DeletionBlocker {
  /** Normalised snake_case code when the server sent one. */
  code: string | null;
  /** Server prose, shown verbatim when no known code matches. */
  message: string | null;
}

/** Blocker codes with EN/NE copy under `console.riderAdmin.deletionBlocker.*`. */
export const KNOWN_BLOCKER_CODES: ReadonlySet<string> = new Set([
  'cod_remaining',
  'remaining_cod',
  'cod_outstanding',
  'cod_held',
  'cod_pending',
  'active_delivery',
  'delivery_in_progress',
  'rider_working',
  'working',
  'rider_online',
  'online',
  'open_orders',
  'active_orders',
  'active_package',
  'pending_payout',
  'payout_pending',
  'earnings_pending',
  'wallet_balance',
  'money_owed',
  'unpaid_earnings',
  'unpaid',
  'open_payout',
  'reserved_package',
  'rider_reserved',
  'rider_busy',
  'busy',
  'rider_active',
  'active',
]);

function normalizeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return code === '' ? null : code;
}

/**
 * Blockers arrive as codes, prose, or `{ code, message }` objects
 * depending on the endpoint revision — normalise all three. A
 * bare snake_case string is a code; anything with spaces is prose.
 */
export function normalizeBlocker(raw: unknown): DeletionBlocker | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (/^[a-z0-9]+(?:[_\s-][a-z0-9]+)*$/i.test(trimmed) && !trimmed.includes(' ')) {
      return { code: normalizeCode(trimmed), message: null };
    }
    const code = normalizeCode(trimmed);
    return code !== null && KNOWN_BLOCKER_CODES.has(code)
      ? { code, message: null }
      : { code: null, message: trimmed };
  }
  if (typeof raw === 'object' && raw !== null) {
    const candidate = raw as Record<string, unknown>;
    const code = normalizeCode(candidate.code ?? candidate.type ?? candidate.reason);
    const message =
      typeof candidate.message === 'string' && candidate.message.trim() !== ''
        ? candidate.message
        : typeof candidate.detail === 'string' && candidate.detail.trim() !== ''
          ? candidate.detail
          : null;
    if (code === null && message === null) return null;
    return { code, message };
  }
  return null;
}

export function normalizeBlockers(raw: unknown): DeletionBlocker[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeBlocker)
    .filter((blocker): blocker is DeletionBlocker => blocker !== null);
}

/**
 * Working/active/reserved blockers stop even stage one (the move
 * to Temporary Deleted). COD/unpaid/payout blockers stop only
 * stage two (permanent deletion from Temporary Deleted).
 */
const WORKING_MARKERS = [
  'working',
  'active',
  'online',
  'busy',
  'reserved',
  'in_progress',
  'package',
  'open_order',
] as const;

export function isWorkingBlocker(blocker: DeletionBlocker): boolean {
  if (blocker.code === null) return false;
  return WORKING_MARKERS.some((marker) => (blocker.code as string).includes(marker));
}

/** Blockers that stop the move to Temporary Deleted. */
export function temporaryMoveBlockers(blockers: readonly DeletionBlocker[]): DeletionBlocker[] {
  return blockers.filter(isWorkingBlocker);
}

/** Blockers that stop only permanent deletion (COD/unpaid/payout…). */
export function permanentOnlyBlockers(blockers: readonly DeletionBlocker[]): DeletionBlocker[] {
  return blockers.filter((blocker) => !isWorkingBlocker(blocker));
}

/** Approve = move to Temporary Deleted: allowed unless working/active. */
export function canApproveDeletionRequest(blockers: readonly DeletionBlocker[]): boolean {
  return temporaryMoveBlockers(blockers).length === 0;
}

/** Permanent delete (Temporary Deleted section only): no blockers at all. */
export function canPermanentlyDelete(blockers: readonly DeletionBlocker[]): boolean {
  return blockers.length === 0;
}

/**
 * Whether a rider row counts as working/active/reserved for the
 * stage-one move: online, busy, or holding a current package.
 */
export function riderIsWorking(rider: {
  riderStatus: string;
  currentOrderId: string | null;
}): boolean {
  return rider.riderStatus !== 'offline' || rider.currentOrderId !== null;
}

/** The slice of a Rider Admin 360 row the account actions judge. */
export interface RiderAdmin360Like {
  userId: string;
  fullName: string;
  riderStatus: string;
  currentOrderId: string | null;
  codHeld: string;
}

export interface RiderDeletionRequestItem {
  id: string;
  riderUserId: string;
  riderName: string;
  phone: string;
  reason: string | null;
  status: string;
  createdAt: string;
  blockers: DeletionBlocker[];
}

export interface TemporaryDeletedRider {
  /** Row id as sent (may be the user id or a rider/record id). */
  id: string;
  /** The user id the /admin/users/:id/* actions target. */
  userId: string;
  fullName: string;
  phone: string;
  temporaryDeletedAt: string | null;
  reason: string | null;
  blockers: DeletionBlocker[];
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function textOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function normalizeDeletionRequestItem(raw: unknown): RiderDeletionRequestItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string') return null;
  return {
    id: item.id,
    riderUserId: textOrEmpty(item.riderUserId ?? item.userId),
    riderName: textOrEmpty(item.riderName ?? item.fullName),
    phone: textOrEmpty(item.phone ?? item.phoneMasked),
    reason: textOrNull(item.reason),
    status: textOrEmpty(item.status) || 'pending',
    createdAt: textOrEmpty(item.createdAt),
    blockers: normalizeBlockers(item.blockers),
  };
}

export function normalizeTemporaryDeletedRider(raw: unknown): TemporaryDeletedRider | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string') return null;
  const userId = textOrEmpty(item.riderUserId ?? item.userId) || item.id;
  return {
    id: item.id,
    userId,
    fullName: textOrEmpty(item.fullName ?? item.riderName),
    phone: textOrEmpty(item.phone ?? item.phoneMasked),
    temporaryDeletedAt: textOrNull(item.temporaryDeletedAt ?? item.deletedAt ?? item.createdAt),
    reason: textOrNull(item.reason),
    blockers: normalizeBlockers(item.blockers),
  };
}

function itemsOf(result: unknown): unknown[] {
  if (
    typeof result === 'object' &&
    result !== null &&
    Array.isArray((result as { items?: unknown }).items)
  ) {
    return (result as { items: unknown[] }).items;
  }
  return Array.isArray(result) ? result : [];
}

export async function listRiderDeletionRequests(
  status: string = 'pending',
): Promise<RiderDeletionRequestItem[]> {
  const result = await apiRequest<unknown>(
    'GET',
    `/api/v1/admin/rider-deletion-requests?status=${encodeURIComponent(status)}`,
  );
  return itemsOf(result)
    .map(normalizeDeletionRequestItem)
    .filter((item): item is RiderDeletionRequestItem => item !== null);
}

/** Approve = move the rider to Temporary Deleted (not permanent). */
export async function approveRiderDeletionRequest(id: string): Promise<void> {
  await apiRequest<unknown>(
    'POST',
    `/api/v1/admin/rider-deletion-requests/${encodeURIComponent(id)}/approve`,
    {},
  );
}

export async function rejectRiderDeletionRequest(id: string, reason: string): Promise<void> {
  await apiRequest<unknown>(
    'POST',
    `/api/v1/admin/rider-deletion-requests/${encodeURIComponent(id)}/reject`,
    { reason },
  );
}

export async function listTemporaryDeletedRiders(): Promise<TemporaryDeletedRider[]> {
  const result = await apiRequest<unknown>('GET', '/api/v1/admin/temporary-deleted-riders');
  return itemsOf(result)
    .map(normalizeTemporaryDeletedRider)
    .filter((item): item is TemporaryDeletedRider => item !== null);
}

function reasonBody(reason: string): { reason?: string } {
  const trimmed = reason.trim();
  return trimmed === '' ? {} : { reason: trimmed };
}

/** Stage one for an active rider (admin-initiated, no request needed). */
export async function temporaryDeleteUser(userId: string, reason: string): Promise<void> {
  await apiRequest<unknown>(
    'POST',
    `/api/v1/admin/users/${encodeURIComponent(userId)}/temporary-delete`,
    reasonBody(reason),
  );
}

export async function restoreTemporaryDeletedUser(
  userId: string,
  reason: string = '',
): Promise<void> {
  await apiRequest<unknown>(
    'POST',
    `/api/v1/admin/users/${encodeURIComponent(userId)}/restore-temporary-delete`,
    reasonBody(reason),
  );
}

/** Stage two — only ever offered from the Temporary Deleted section. */
export async function permanentDeleteUser(userId: string, reason: string): Promise<void> {
  await apiRequest<unknown>(
    'POST',
    `/api/v1/admin/users/${encodeURIComponent(userId)}/permanent-delete`,
    reasonBody(reason),
  );
}
