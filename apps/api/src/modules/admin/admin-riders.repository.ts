import { Injectable } from '@nestjs/common';
import type { KycStatus, RiderDocType, RiderStatus, VehicleType } from '@etarkari/shared/enums';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The admin rider statements (T6.02): the KYC queue list, the
 * detail read, and the locked decision/commission/document
 * writes.
 *
 * Every read carries the account facts a reviewer needs (name,
 * phone, account status) and the attached document types, in the
 * same statement — a queue page must not fan out per rider. The
 * encrypted identity columns are selected only so the service can
 * decrypt for the masked last-4; the hashes are never selected
 * here (admin review has no duplicate question to answer), and
 * neither crosses the wire. Document file keys are selected only
 * on the detail path, where the service turns each into a signed
 * URL; the key itself never leaves this layer.
 *
 * Decisions run under the rider row lock so two admins deciding
 * at once serialize: the second sees the first's committed
 * status and gets the conflict, never a double decision.
 */

/** One rider as the admin service judges and renders it. */
export interface AdminRiderRow extends Row {
  id: string;
  user_id: string;
  user_full_name: string;
  user_phone: string;
  user_status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
  address_text: string;
  latitude: number;
  longitude: number;
  citizenship_no_enc: Buffer;
  license_no_enc: Buffer;
  /** `YYYY-MM-DD` (the DATE column rendered as text). */
  license_expiry: string;
  vehicle_type: VehicleType;
  vehicle_number: string;
  kyc_status: KycStatus;
  kyc_reviewed_by: string | null;
  kyc_reviewed_at: Date | null;
  kyc_rejection_reason: string | null;
  status: RiderStatus;
  rider_commission_rate: string;
  per_delivery_bonus: string;
  rating_avg: string;
  rating_count: number;
  total_deliveries: number;
  /** Attached document types (empty array, never null). */
  document_types: RiderDocType[];
  created_at: Date;
  updated_at: Date;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

/** One attached document on the detail read; the key stays internal. */
export interface AdminRiderDocumentRow extends Row {
  doc_type: RiderDocType;
  status: KycStatus;
  file_key: string;
  upload_id: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  created_at: Date;
}

const ADMIN_RIDER_COLUMNS = `r.id, r.user_id,
  u.full_name AS user_full_name, u.phone AS user_phone, u.status AS user_status,
  r.address_text,
  ST_Y(r.home_location::geometry) AS latitude,
  ST_X(r.home_location::geometry) AS longitude,
  r.citizenship_no_enc, r.license_no_enc,
  r.license_expiry::text AS license_expiry,
  r.vehicle_type, r.vehicle_number,
  r.kyc_status, r.kyc_reviewed_by, r.kyc_reviewed_at, r.kyc_rejection_reason,
  r.status,
  r.rider_commission_rate::text AS rider_commission_rate,
  r.per_delivery_bonus::text AS per_delivery_bonus,
  r.rating_avg::text AS rating_avg, r.rating_count, r.total_deliveries,
  COALESCE(
    (SELECT array_agg(d.doc_type::text ORDER BY d.doc_type)
       FROM rider_documents d WHERE d.rider_id = r.id),
    ARRAY[]::text[]
  ) AS document_types,
  r.created_at, r.updated_at,
  to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

const ADMIN_RIDER_FROM = `FROM riders r
  JOIN users u ON u.id = r.user_id`;

export interface AdminRiderListFilters {
  kycStatus?: KycStatus;
  status?: RiderStatus;
  vehicleType?: VehicleType;
}

@Injectable()
export class AdminRidersRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of riders, oldest first — the KYC queue is
   * worked front to back, so `pending` riders surface in
   * onboarding order. Filters are allowlisted enums bound as
   * parameters; the cursor is the `(created_at, id)` row
   * comparison at microsecond precision.
   */
  async list(
    filters: AdminRiderListFilters,
    cursor: { c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<AdminRiderRow[]> {
    return this.db.query<AdminRiderRow>(
      `SELECT ${ADMIN_RIDER_COLUMNS} ${ADMIN_RIDER_FROM}
        WHERE u.temporary_deleted_at IS NULL
          AND ($1::kyc_status IS NULL OR r.kyc_status = $1)
          AND ($2::rider_status IS NULL OR r.status = $2)
          AND ($3::vehicle_type IS NULL OR r.vehicle_type = $3)
          AND ($4::timestamptz IS NULL OR (r.created_at, r.id) > ($4::timestamptz, $5::uuid))
        ORDER BY r.created_at ASC, r.id ASC
        LIMIT $6`,
      [
        filters.kycStatus ?? null,
        filters.status ?? null,
        filters.vehicleType ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** One rider with account facts, or null. */
  async findById(riderId: string): Promise<AdminRiderRow | null> {
    return this.db.queryOne<AdminRiderRow>(
      `SELECT ${ADMIN_RIDER_COLUMNS} ${ADMIN_RIDER_FROM} WHERE r.id = $1`,
      [riderId],
    );
  }

  /** One rider, locked for the transaction (decisions serialize on it). */
  async lockById(client: TxClient, riderId: string): Promise<AdminRiderRow | null> {
    const { rows } = await client.query<AdminRiderRow>(
      `SELECT ${ADMIN_RIDER_COLUMNS} ${ADMIN_RIDER_FROM}
        WHERE r.id = $1
        FOR UPDATE OF r`,
      [riderId],
    );
    return rows[0] ?? null;
  }

  /** Attached documents with upload ids and file keys (detail/signed URLs). */
  async documents(
    client: TxClient,
    riderId: string,
    ownerUserId: string,
  ): Promise<AdminRiderDocumentRow[]> {
    const { rows } = await client.query<AdminRiderDocumentRow>(
      `SELECT d.doc_type, d.status, d.file_key, u.id AS upload_id,
              d.reviewed_by, d.reviewed_at, d.created_at
         FROM rider_documents d
         LEFT JOIN file_uploads u
           ON u.storage_key = d.file_key AND u.owner_user_id = $2
        WHERE d.rider_id = $1
        ORDER BY d.doc_type`,
      [riderId, ownerUserId],
    );
    return rows;
  }

  /** Document states only, for the approval precondition inside the lock. */
  async documentStates(
    client: TxClient,
    riderId: string,
  ): Promise<Array<{ docType: RiderDocType; status: KycStatus }>> {
    const { rows } = await client.query<{ doc_type: RiderDocType; status: KycStatus }>(
      'SELECT doc_type, status FROM rider_documents WHERE rider_id = $1 ORDER BY doc_type',
      [riderId],
    );
    return rows.map((row) => ({ docType: row.doc_type, status: row.status }));
  }

  /**
   * Applies a KYC decision in ONE statement. Reject sets
   * `status = 'offline'` alongside `kyc_status`, so
   * `chk_online_requires_kyc` is satisfied by the new row
   * (roadmap: "reject forces offline first") and the audit
   * trigger fires once. Approve clears any previous rejection
   * reason and leaves availability alone — approval never puts
   * the rider online. Both stamp the deciding admin.
   *
   * The `kyc_status = ANY($from)` predicate is the race backstop
   * behind the service's locked-row check. Returns the re-read
   * row, or null when the predicate refused.
   */
  async decideKyc(
    client: TxClient,
    riderId: string,
    action: 'approve' | 'reject',
    from: readonly KycStatus[],
    adminId: string,
    reason: string | null,
  ): Promise<AdminRiderRow | null> {
    const sets =
      action === 'approve'
        ? `kyc_status = 'approved', kyc_reviewed_by = $3, kyc_reviewed_at = now(),
           kyc_rejection_reason = NULL`
        : `kyc_status = 'rejected', kyc_reviewed_by = $3, kyc_reviewed_at = now(),
           kyc_rejection_reason = $4, status = 'offline'`;
    const params: unknown[] =
      action === 'approve' ? [riderId, [...from], adminId] : [riderId, [...from], adminId, reason];
    const { rows } = await client.query<{ id: string }>(
      `UPDATE riders SET ${sets}, updated_at = now()
        WHERE id = $1 AND kyc_status = ANY($2::kyc_status[])
        RETURNING id`,
      params,
    );
    if (rows.length === 0) return null;
    return this.lockById(client, riderId);
  }

  /**
   * Sets the commission config. A changed value is audited by the
   * DB trigger (`riders.update`, full row diff); unchanged values
   * update the row to itself and the trigger's WHEN clause stays
   * silent — a no-op success with no audit row, by design (the
   * store commission precedent). `undefined` keeps the column.
   */
  async updateCommission(
    client: TxClient,
    riderId: string,
    fields: { riderCommissionRate?: string; perDeliveryBonus?: string },
  ): Promise<AdminRiderRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE riders SET
         rider_commission_rate = COALESCE($2::numeric, rider_commission_rate),
         per_delivery_bonus = COALESCE($3::numeric, per_delivery_bonus),
         updated_at = now()
        WHERE id = $1
        RETURNING id`,
      [riderId, fields.riderCommissionRate ?? null, fields.perDeliveryBonus ?? null],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, riderId);
  }

  /**
   * Stamps one document's review status. Returns the previous
   * status, or null when no such document is attached. The
   * caller holds the rider row lock, so the read-then-write of
   * the previous status cannot race another admin decision; a
   * rider replacing the document concurrently serializes on the
   * same lock in their attach path only via the user-row lock —
   * the document row lock here is what makes this statement's
   * own judgement stable.
   */
  async reviewDocument(
    client: TxClient,
    riderId: string,
    docType: RiderDocType,
    status: 'pending' | 'approved' | 'rejected',
    adminId: string,
  ): Promise<{ previousStatus: KycStatus; reviewedAt: Date } | null> {
    const { rows: current } = await client.query<{ status: KycStatus }>(
      `SELECT status FROM rider_documents
        WHERE rider_id = $1 AND doc_type = $2
        FOR UPDATE`,
      [riderId, docType],
    );
    const previous = current[0];
    if (previous === undefined) return null;
    const { rows } = await client.query<{ reviewed_at: Date }>(
      `UPDATE rider_documents
          SET status = $3, reviewed_by = $4, reviewed_at = now()
        WHERE rider_id = $1 AND doc_type = $2
        RETURNING reviewed_at`,
      [riderId, docType, status, adminId],
    );
    const reviewedAt = rows[0]?.reviewed_at;
    if (reviewedAt === undefined) return null;
    return { previousStatus: previous.status, reviewedAt };
  }

  /**
   * Returns an approved profile to `pending` and forces it
   * offline (a document moved out of `approved` under it). One
   * statement, so the online check sees only the final row; the
   * trigger audits the KYC flip as `riders.update`. A no-op when
   * the profile is not approved. Returns the re-read row.
   */
  async resetKycToPending(client: TxClient, riderId: string): Promise<AdminRiderRow | null> {
    await client.query(
      `UPDATE riders SET
         kyc_status = 'pending', kyc_reviewed_by = NULL, kyc_reviewed_at = NULL,
         kyc_rejection_reason = NULL, status = 'offline', updated_at = now()
        WHERE id = $1 AND kyc_status = 'approved'`,
      [riderId],
    );
    return this.lockById(client, riderId);
  }
}
