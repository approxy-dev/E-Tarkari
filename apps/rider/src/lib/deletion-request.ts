import { apiRequest } from './api';

/**
 * Rider account-deletion REQUESTS (Boss policy, 2026-12-26): a
 * rider can never delete their own account. They send a request,
 * an admin reviews it, and only the admin permanently deletes —
 * and only when no COD cash remains with the rider and the rider
 * is not working. Temporary deactivation (admin, reversible) is
 * the alternative while either blocker stands.
 *
 * The contract landed ahead of its generated OpenAPI operations,
 * so these are local typed wrappers over {@link apiRequest}:
 *   POST   /me/deletion-request   { reason? } → the request
 *   GET    /me/deletion-request   → { request | null }
 *   DELETE /me/deletion-request   → cancel the pending request
 * Once the operations are generated, swap the bodies for
 * `getApiClient().operations.*` and delete this note.
 */

export type DeletionRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface RiderDeletionRequest {
  id: string;
  status: DeletionRequestStatus | (string & {});
  /** The rider's optional reason. */
  reason: string | null;
  /** The admin's note on a rejection, when the API sends one. */
  rejectionReason: string | null;
  createdAt: string;
}

type RawRequest = {
  id?: unknown;
  status?: unknown;
  reason?: unknown;
  rejectionReason?: unknown;
  adminReason?: unknown;
  reviewReason?: unknown;
  decisionReason?: unknown;
  createdAt?: unknown;
} | null;

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** Defensive shape-normaliser: unknown fields never crash the card. */
export function normalizeDeletionRequest(raw: unknown): RiderDeletionRequest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const candidate = raw as RawRequest;
  if (candidate === null || typeof candidate.id !== 'string') return null;
  return {
    id: candidate.id,
    status: typeof candidate.status === 'string' ? candidate.status : 'pending',
    reason: textOrNull(candidate.reason),
    rejectionReason:
      textOrNull(candidate.rejectionReason) ??
      textOrNull(candidate.adminReason) ??
      textOrNull(candidate.reviewReason) ??
      textOrNull(candidate.decisionReason),
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : '',
  };
}

export type DeletionRequestPhase = 'none' | 'pending' | 'approved' | 'rejected' | 'cancelled';

/**
 * Which face the account card shows. An unrecognised status is
 * treated as pending: never offer a second request while the
 * server may already hold one.
 */
export function deletionRequestPhase(request: RiderDeletionRequest | null): DeletionRequestPhase {
  if (request === null) return 'none';
  // Two-stage deletion: approval moves the rider to Temporary
  // Deleted first; permanent deletion is a later admin step.
  switch (request.status) {
    case 'approved':
    case 'temporary_deleted':
    case 'temp_deleted':
    case 'temporarily_deleted':
      return 'approved';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'pending';
  }
}

/** A fresh request may be sent only with none live or after a rejection/cancel. */
export function canRequestDeletion(request: RiderDeletionRequest | null): boolean {
  const phase = deletionRequestPhase(request);
  return phase === 'none' || phase === 'rejected' || phase === 'cancelled';
}

/** POST body: the optional reason, trimmed and capped; omitted when blank. */
export function deletionRequestBody(reason: string): { reason?: string } {
  const trimmed = reason.trim().slice(0, 500);
  return trimmed === '' ? {} : { reason: trimmed };
}

export async function fetchMyDeletionRequest(): Promise<RiderDeletionRequest | null> {
  const result = await apiRequest<{ request: unknown }>('GET', '/api/v1/me/deletion-request');
  return normalizeDeletionRequest(result?.request ?? null);
}

export async function requestAccountDeletion(reason: string): Promise<RiderDeletionRequest | null> {
  const result = await apiRequest<unknown>(
    'POST',
    '/api/v1/me/deletion-request',
    deletionRequestBody(reason),
  );
  // The contract answers the request itself; tolerate a wrapped shape.
  const wrapped =
    typeof result === 'object' && result !== null && 'request' in result
      ? (result as { request: unknown }).request
      : result;
  return normalizeDeletionRequest(wrapped);
}

export async function cancelDeletionRequest(): Promise<void> {
  await apiRequest<unknown>('DELETE', '/api/v1/me/deletion-request');
}
