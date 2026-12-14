import type { KycStatus, RiderDocType } from '@etarkari/shared/enums';

/**
 * The KYC review state machine (T6.02), recorded in
 * `docs/phase6-notes.md` §2. There is no DB state machine for
 * `riders.kyc_status` — `chk_online_requires_kyc` only ties
 * availability to approval — so this table is the authority and
 * the service enforces it under the rider row lock, the
 * store-approval pattern (T3.10).
 *
 *   approve : pending  → approved   (first approval)
 *             rejected → approved   (the admin changed their mind,
 *                                     or the rider fixed the facts
 *                                     without a profile edit)
 *             expired  → approved   (reinstate; the service still
 *                                     refuses a lapsed licence
 *                                     expiry date, so this cannot
 *                                     resurrect an expired licence)
 *   reject  : pending  → rejected   (refused application)
 *             approved → rejected   (revocation: fraud, complaints;
 *                                     forces `offline` in the same
 *                                     statement, busy included —
 *                                     an emergency stop that waits
 *                                     for a delivery to finish is
 *                                     not a stop)
 *             expired  → rejected   (close out an expired profile)
 *
 * Everything else — same-state repeats included — is illegal and
 * answers 409 `KYC_STATUS_CONFLICT`, like `STORE_STATUS_CONFLICT`:
 * re-approving must not rewrite `kyc_reviewed_by/at` (the original
 * decision is a fact), and a repeated rejection with a new reason
 * would mint a second decision row and overwrite the reason the
 * rider was already shown. Approval never puts the rider online;
 * going online is the rider's own act (T6.03).
 */

export type KycDecisionAction = 'approve' | 'reject';

export interface KycTransition {
  to: KycStatus;
  from: readonly KycStatus[];
  reasonRequired: boolean;
}

export const KYC_TRANSITIONS: Readonly<Record<KycDecisionAction, KycTransition>> = {
  approve: { to: 'approved', from: ['pending', 'rejected', 'expired'], reasonRequired: false },
  reject: { to: 'rejected', from: ['pending', 'approved', 'expired'], reasonRequired: true },
};

/** Whether `action` may run on a profile currently in `status`. */
export function canDecideKyc(action: KycDecisionAction, status: KycStatus): boolean {
  return KYC_TRANSITIONS[action].from.includes(status);
}

/**
 * The documents approval requires. No setting or schema column
 * names a required set, so this is the decision (phase6-notes
 * §2): citizenship (`nid_front`) and the driving licence
 * (`license`) — the two identity facts onboarding collects
 * numbers for. `nid_back`, `vehicle_registration` and `selfie`
 * stay optional: a bicycle rider has no vehicle registration to
 * show (the `vehicle_number` trap of §1.1), and requiring the
 * back of the citizenship card would block riders whose front
 * scan already carries the number the reviewer checks. If
 * operations later wants more, this list is the one place.
 */
export const REQUIRED_RIDER_DOC_TYPES: readonly RiderDocType[] = ['nid_front', 'license'];

/** One attached document as approval judges it. */
export interface DocumentState {
  docType: RiderDocType;
  status: KycStatus;
}

export interface RequiredDocumentsVerdict {
  /** Required types with no attached document. */
  missing: RiderDocType[];
  /** Required types attached but rejected by a reviewer. */
  rejected: RiderDocType[];
}

/**
 * Whether the attached documents let approval proceed: every
 * required type present and none of them rejected. A required
 * document still `pending` does not block — the profile decision
 * is the review, and approving the profile while a document sits
 * pending is the admin saying the set as a whole passed (the
 * per-document status can still be stamped afterwards). A
 * rejected one blocks: approving over a reviewer's rejection
 * would make the per-document status meaningless.
 */
export function judgeRequiredDocuments(
  documents: readonly DocumentState[],
): RequiredDocumentsVerdict {
  const byType = new Map(documents.map((doc) => [doc.docType, doc.status]));
  const missing: RiderDocType[] = [];
  const rejected: RiderDocType[] = [];
  for (const docType of REQUIRED_RIDER_DOC_TYPES) {
    const status = byType.get(docType);
    if (status === undefined) missing.push(docType);
    else if (status === 'rejected') rejected.push(docType);
  }
  return { missing, rejected };
}

/** Required types not attached at all (the queue's at-a-glance list). */
export function missingRequiredDocuments(attached: readonly RiderDocType[]): RiderDocType[] {
  const present = new Set(attached);
  return REQUIRED_RIDER_DOC_TYPES.filter((docType) => !present.has(docType));
}
