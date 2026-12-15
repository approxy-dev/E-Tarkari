import { Inject, Injectable, Logger } from '@nestjs/common';
import { RIDER_DOC_TYPES, type RiderDocType } from '@etarkari/shared/enums';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import { NotificationService } from '../../common/notifications/notification.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  clampLimit,
  cursorPage,
  decodeCursor,
  type CursorPage,
} from '../../common/pagination/pagination.js';
import { AppConfig } from '../../config/config.module.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { DbService } from '../../db/db.service.js';
import type {
  AdminRiderDetail,
  AdminRiderDocument,
  AdminRiderListQuery,
  AdminRiderSummary,
  ApproveRiderKycBody,
  RejectRiderKycBody,
  ReviewRiderDocumentBody,
  RiderDocumentReviewResponse,
  UpdateRiderCommissionBody,
} from '../../openapi/schemas/rider.schema.js';
import { STORAGE_PORT, type StoragePort } from '../../storage/storage.port.js';
import { kathmanduDate, maskIdentityNumber } from '../riders/rider.rules.js';
import {
  KYC_TRANSITIONS,
  canDecideKyc,
  judgeRequiredDocuments,
  missingRequiredDocuments,
  type KycDecisionAction,
} from './admin-riders.rules.js';
import {
  AdminRidersRepository,
  type AdminRiderDocumentRow,
  type AdminRiderRow,
} from './admin-riders.repository.js';

/**
 * Admin KYC review (T6.02), recorded in `docs/phase6-notes.md` §2.
 *
 * The state machine lives in `admin-riders.rules.ts` and is
 * enforced under the rider row lock; illegal transitions —
 * same-state repeats included — answer 409 `KYC_STATUS_CONFLICT`
 * (the store-approval precedent). Approval additionally requires
 * the required documents (`nid_front` + `license`) present and
 * not rejected and the licence expiry still ahead, else 422
 * `KYC_DOCUMENTS_INCOMPLETE` / a licence-expiry field error.
 *
 * Audit, reconciled with the trigger (§3 rule 8): a KYC flip
 * fires `trg_audit_riders_u` as `riders.update` (entity `riders`,
 * full old/new row, identity columns redacted) and that row
 * cannot carry the reason. The API therefore writes the decision
 * row — `rider.kyc_approve` / `rider.kyc_reject` (entity `rider`,
 * from/to status, the reason) — in the same transaction. Two
 * rows, non-overlapping payloads, the `store.approve` pairing.
 * Per-document review writes `rider.document_review` (no trigger
 * exists on `rider_documents`); commission edits write no API row
 * at all, the trigger's `riders.update` already carrying old/new
 * values and there being no reason to record.
 *
 * Identity numbers are masked last-4 for admins too, decrypted
 * at read; an undecryptable ciphertext (the seeded demo riders'
 * dummy bytes) answers `null` with a warning naming only the
 * rider id — the queue must not 500 on a seed row, and the full
 * number never crosses the wire, a log line or an audit payload
 * in any case. Document bytes are reached through signed URLs
 * minted per detail read (≤ 5 min, actor-bound, audited on
 * fetch); the URL itself is never logged or audited.
 *
 * The rider is notified of each decision in the deciding
 * transaction (T7.06), in their preferred language; the
 * rejection reason itself stays on `GET /me/rider`, never in a
 * pushed body.
 */

/** Shape check only; a malformed id is a nonexistent rider, not a 422. */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The cursor timestamp shape `created_at_cursor` mints (microseconds, UTC). */
const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

const CITIZENSHIP_PURPOSE = 'riders.citizenship_no_enc';
const LICENSE_PURPOSE = 'riders.license_no_enc';

@Injectable()
export class AdminRidersService {
  private readonly logger = new Logger('AdminRiders');
  /** Rider+column pairs already warned about (seed rows warn once, not per queue read). */
  private readonly warnedUndecryptable = new Set<string>();

  constructor(
    private readonly db: DbService,
    private readonly repo: AdminRidersRepository,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly notifications: NotificationService,
    private readonly config: AppConfig,
  ) {}

  /** The KYC queue (or any slice), oldest first, keyset-paginated. */
  async list(
    caller: AuthenticatedUser,
    query: AdminRiderListQuery,
  ): Promise<CursorPage<AdminRiderSummary>> {
    this.assertAdmin(caller);
    const limit = clampLimit(query.limit);
    const cursor =
      query.cursor === undefined
        ? null
        : decodeCursor<{ c: string; id: string }>(query.cursor, { c: 'string', id: 'string' });
    if (cursor !== null && !(CURSOR_TIMESTAMP.test(cursor.c) && UUID_SHAPE.test(cursor.id))) {
      throw Errors.validation([{ field: 'cursor', rule: 'cursor_invalid' }]);
    }
    const rows = await this.repo.list(
      { kycStatus: query.kycStatus, status: query.status, vehicleType: query.vehicleType },
      cursor,
      limit + 1,
    );
    return cursorPage(
      rows,
      limit,
      (row) => this.toSummary(row),
      (row) => ({ c: row.created_at_cursor, id: row.id }),
    );
  }

  /**
   * One rider with documents and freshly minted signed URLs.
   * Minting is per read and never cached: each detail answer is a
   * new short-lived capability bundle for the requesting admin.
   */
  async get(caller: AuthenticatedUser, riderId: string): Promise<AdminRiderDetail> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    const { row, documents } = await this.db.withTx(caller.id, async (client) => {
      const found = await this.repo.lockById(client, riderId);
      if (found === null) throw Errors.notFound('rider');
      return {
        row: found,
        documents: await this.repo.documents(client, found.id, found.user_id),
      };
    });
    // Signed document URLs live at most five minutes (roadmap §8
    // cap); S3_SIGNED_DOWNLOAD_TTL_SECONDS may shorten, never widen.
    const expiresAt = new Date(Date.now() + this.config.S3_SIGNED_DOWNLOAD_TTL_SECONDS * 1000);
    const rendered: AdminRiderDocument[] = [];
    for (const doc of documents) {
      rendered.push(await this.toDocument(caller, doc, expiresAt));
    }
    return { ...this.toSummary(row), documents: rendered };
  }

  /** pending/rejected/expired → approved. Stamps reviewer; never goes online. */
  approve(
    caller: AuthenticatedUser,
    riderId: string,
    body: ApproveRiderKycBody,
    context: { ip?: string | null },
  ): Promise<AdminRiderSummary> {
    return this.decide(caller, riderId, 'approve', body.reason, context);
  }

  /** pending/approved/expired → rejected, forcing offline. Reason required (schema). */
  reject(
    caller: AuthenticatedUser,
    riderId: string,
    body: RejectRiderKycBody,
    context: { ip?: string | null },
  ): Promise<AdminRiderSummary> {
    return this.decide(caller, riderId, 'reject', body.reason, context, body.reasonCode);
  }

  /**
   * Sets one document's review status. Moving a document out of
   * `approved` under an approved profile returns the profile to
   * `pending` and forces the rider offline in the same
   * transaction — approval was given for the document set as it
   * stood. Approving a document never auto-approves the profile.
   */
  async reviewDocument(
    caller: AuthenticatedUser,
    riderId: string,
    docType: string,
    body: ReviewRiderDocumentBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderDocumentReviewResponse> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    if (!(RIDER_DOC_TYPES as readonly string[]).includes(docType)) {
      throw Errors.validation([{ field: 'docType', rule: 'invalid_doc_type' }]);
    }
    const type = docType as RiderDocType;
    return this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, riderId);
      if (current === null) throw Errors.notFound('rider');
      const reviewed = await this.repo.reviewDocument(
        client,
        riderId,
        type,
        body.status,
        caller.id,
      );
      if (reviewed === null) throw Errors.notFound('rider_document');
      if (reviewed.previousStatus === body.status) {
        // Same-state repeat: the write above re-stamped the same
        // status, so refuse and roll the whole transaction back —
        // the original review stamps are the fact to keep.
        throw new AppError('KYC_STATUS_CONFLICT', {
          fromStatus: reviewed.previousStatus,
          toStatus: body.status,
          docType: type,
        });
      }
      const resetKyc = current.kyc_status === 'approved' && body.status !== 'approved';
      const after = resetKyc ? await this.repo.resetKycToPending(client, riderId) : current;
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderDocumentReview,
        entityType: 'rider',
        entityId: riderId,
        oldData: { docType: type, status: reviewed.previousStatus },
        data: {
          docType: type,
          fromStatus: reviewed.previousStatus,
          toStatus: body.status,
          kycReset: resetKyc,
          ...(body.reason === undefined ? {} : { reason: body.reason }),
        },
        ip: context.ip ?? null,
      });
      // T7.06: only the consequential document review notifies —
      // one that pauses an approval and forces the rider offline.
      // Routine document approvals are visible in the app and
      // would be push noise. Keyed by the review stamp so a later
      // reset notifies again.
      if (resetKyc) {
        await this.notifications.enqueue(client, {
          userId: current.user_id,
          templateKey: 'kycDocumentsNeedAttention',
          dedupeKey: `rider.kyc_reset:${riderId}:${type}:${reviewed.reviewedAt.toISOString()}`,
          data: { entityType: 'rider', entityId: riderId, riderId },
        });
      }
      return {
        docType: type,
        status: body.status,
        reviewedBy: caller.id,
        reviewedAt: reviewed.reviewedAt.toISOString(),
        riderKycStatus: (after ?? current).kyc_status,
        riderStatus: (after ?? current).status,
      };
    });
  }

  /**
   * Edits the commission config in any KYC status (terms can be
   * agreed before approval). Trigger-audited when a value
   * actually changes; current values are a no-op success.
   */
  async updateCommission(
    caller: AuthenticatedUser,
    riderId: string,
    body: UpdateRiderCommissionBody,
  ): Promise<AdminRiderSummary> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, riderId);
      if (current === null) throw Errors.notFound('rider');
      const updated = await this.repo.updateCommission(client, riderId, {
        riderCommissionRate: body.riderCommissionRate,
        perDeliveryBonus: body.perDeliveryBonus,
      });
      if (updated === null) throw Errors.notFound('rider');
      return updated;
    });
    return this.toSummary(row);
  }

  private async decide(
    caller: AuthenticatedUser,
    riderId: string,
    action: KycDecisionAction,
    reason: string | undefined,
    context: { ip?: string | null },
    reasonCode?: string,
  ): Promise<AdminRiderSummary> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    const rule = KYC_TRANSITIONS[action];
    const row = await this.db.withTx(caller.id, async (client) => {
      const current = await this.repo.lockById(client, riderId);
      if (current === null) throw Errors.notFound('rider');
      if (!canDecideKyc(action, current.kyc_status)) {
        throw new AppError('KYC_STATUS_CONFLICT', {
          fromStatus: current.kyc_status,
          toStatus: rule.to,
        });
      }
      if (action === 'approve') {
        const verdict = judgeRequiredDocuments(await this.repo.documentStates(client, riderId));
        if (verdict.missing.length > 0 || verdict.rejected.length > 0) {
          throw new AppError('KYC_DOCUMENTS_INCOMPLETE', {
            missingDocuments: verdict.missing.join(','),
            rejectedDocuments: verdict.rejected.join(','),
            fields: [
              ...verdict.missing.map((docType) => ({
                field: `documents.${docType}`,
                rule: 'required',
              })),
              ...verdict.rejected.map((docType) => ({
                field: `documents.${docType}`,
                rule: 'document_rejected',
              })),
            ],
          });
        }
        if (current.license_expiry <= kathmanduDate(new Date())) {
          throw Errors.validation([{ field: 'licenseExpiry', rule: 'license_expired_or_too_far' }]);
        }
      }
      const updated = await this.repo.decideKyc(
        client,
        riderId,
        action,
        rule.from,
        caller.id,
        reason ?? null,
      );
      if (updated === null) {
        throw new AppError('KYC_STATUS_CONFLICT', {
          fromStatus: current.kyc_status,
          toStatus: rule.to,
        });
      }
      // Redesign Phase F: keep the registration draft and the
      // coded rejection reason in step with the KYC decision, so
      // the rider app reads one state whichever surface it polls.
      await client.query(
        `UPDATE riders SET kyc_rejection_reason_code = $2 WHERE id = $1`,
        [riderId, action === 'reject' ? (reasonCode ?? 'other') : null],
      );
      await client.query(
        `UPDATE rider_registration_drafts
            SET status = $1, reviewed_by = $2, reviewed_at = now(),
                rejection_reason_code = $3, rejection_note = $4
          WHERE user_id = $5 AND status IN ('submitted', 'under_review')`,
        [
          action === 'approve' ? 'approved' : 'rejected',
          caller.id,
          action === 'reject' ? (reasonCode ?? 'other') : null,
          action === 'reject' ? (reason ?? null) : null,
          updated.user_id,
        ],
      );
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: action === 'approve' ? AUDIT_ACTIONS.riderKycApprove : AUDIT_ACTIONS.riderKycReject,
        entityType: 'rider',
        entityId: riderId,
        oldData: { kycStatus: current.kyc_status, status: current.status },
        data: {
          fromStatus: current.kyc_status,
          toStatus: rule.to,
          ...(action === 'reject'
            ? { riderStatusBefore: current.status, riderStatusAfter: 'offline' }
            : {}),
          ...(reason === undefined ? {} : { reason }),
        },
        ip: context.ip ?? null,
      });
      // T7.06: the rider hears the decision in the deciding
      // transaction, in their preferred language. The reason
      // stays on the profile (the app shows it), never in a
      // pushed body. Keyed by the review stamp: KYC can be
      // decided, reset and decided again, and each decision
      // notifies once.
      await this.notifications.enqueue(client, {
        userId: updated.user_id,
        templateKey: action === 'approve' ? 'kycApproved' : 'kycRejected',
        dedupeKey:
          `rider.kyc_${action === 'approve' ? 'approved' : 'rejected'}:${riderId}:` +
          `${updated.kyc_reviewed_at?.toISOString() ?? 'unstamped'}`,
        data: { entityType: 'rider', entityId: riderId, riderId },
      });
      return updated;
    });
    return this.toSummary(row);
  }

  /** Defence in depth: the global RolesGuard already said admin-only. */
  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }

  /**
   * Masked last-4, or null when the ciphertext cannot be
   * decrypted (seeded demo rows carry dummy bytes; a lost key
   * version would look the same). The warning names the rider
   * and column only — never bytes, never a number.
   */
  private maskedOrNull(riderId: string, purpose: string, payload: Buffer): string | null {
    try {
      return maskIdentityNumber(this.encryption.decrypt(purpose, payload));
    } catch {
      const key = `${riderId}:${purpose}`;
      if (!this.warnedUndecryptable.has(key)) {
        this.warnedUndecryptable.add(key);
        this.logger.warn(
          `rider ${riderId}: ${purpose} cannot be decrypted; answering masked number as null`,
        );
      }
      return null;
    }
  }

  private async toDocument(
    caller: AuthenticatedUser,
    doc: AdminRiderDocumentRow,
    expiresAt: Date,
  ): Promise<AdminRiderDocument> {
    // No upload row, no signed URL: the signed route serves
    // confirmed uploads, so minting for a key it would 404 only
    // teaches the console to render a dead link.
    const signed =
      doc.upload_id === null
        ? null
        : await this.storage.createSignedDownloadUrl({
            storageKey: doc.file_key,
            purpose: 'rider_document',
            actorUserId: caller.id,
            expiresAt,
          });
    return {
      docType: doc.doc_type,
      status: doc.status,
      uploadId: doc.upload_id,
      reviewedBy: doc.reviewed_by,
      reviewedAt: doc.reviewed_at?.toISOString() ?? null,
      signedUrl: signed?.url ?? null,
      signedUrlExpiresAt: signed?.expiresAt.toISOString() ?? null,
      createdAt: doc.created_at.toISOString(),
    };
  }

  private toSummary(row: AdminRiderRow): AdminRiderSummary {
    return {
      id: row.id,
      user: {
        id: row.user_id,
        fullName: row.user_full_name,
        phone: row.user_phone,
        status: row.user_status,
      },
      addressText: row.address_text,
      latitude: row.latitude,
      longitude: row.longitude,
      citizenshipNumberMasked: this.maskedOrNull(
        row.id,
        CITIZENSHIP_PURPOSE,
        row.citizenship_no_enc,
      ),
      licenseNumberMasked: this.maskedOrNull(row.id, LICENSE_PURPOSE, row.license_no_enc),
      licenseExpiry: row.license_expiry,
      vehicleType: row.vehicle_type,
      vehicleNumber: row.vehicle_number,
      kycStatus: row.kyc_status,
      kycRejectionReason: row.kyc_rejection_reason,
      kycReviewedBy: row.kyc_reviewed_by,
      kycReviewedAt: row.kyc_reviewed_at?.toISOString() ?? null,
      status: row.status,
      riderCommissionRate: row.rider_commission_rate,
      perDeliveryBonus: row.per_delivery_bonus,
      ratingAvg: row.rating_avg,
      ratingCount: row.rating_count,
      totalDeliveries: row.total_deliveries,
      documentCount: row.document_types.length,
      missingRequiredDocuments: missingRequiredDocuments(row.document_types),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }
}
