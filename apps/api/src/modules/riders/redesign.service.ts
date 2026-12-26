import { Injectable } from '@nestjs/common';
import type { RiderDocType } from '@etarkari/shared/enums';
import { RIDER_DOC_TYPES } from '@etarkari/shared/enums';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { AppConfig } from '../../config/config.module.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { hmacSha256Hex } from '../../crypto/hex.js';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type {
  AttachRegistrationDocumentBody,
  AvailablePackage,
  AvailablePackages,
  CodDeposit,
  CodLedger,
  CreateCodDepositBody,
  EarningBreakdown,
  PackageReservation,
  RiderRegistration,
  SaveRegistrationDraftBody,
} from '../../openapi/schemas/redesign.schema.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { DispatchService } from './dispatch.service.js';
import {
  earningBreakdown,
  isReservationLive,
  judgeCodDeposit,
  mapDeepLink,
  missingRegistrationFields,
  requiredRegistrationDocuments,
  reservationSecondsRemaining,
} from './redesign.rules.js';
import {
  isAcceptableLicenseExpiry,
  isCalendarDate,
  kathmanduDate,
  maskIdentityNumber,
  normalizeIdentityNumber,
  normalizeVehicleNumber,
} from './rider.rules.js';

/**
 * Redesign Phase F rider surfaces: registration drafts (0025),
 * package reservation/confirm-take (0026) and the COD ledger +
 * deposits (0027). Identity numbers follow the T6.01 treatment
 * exactly — canonicalise, AES-256-GCM encrypt per column purpose,
 * HMAC hash for duplicates, masked last-4 out, never logged or
 * audited. Money/stock/order rules stay in the DB; this service
 * judges eligibility and writes the audit/claim trail.
 */

const CITIZENSHIP_PURPOSE = 'riders.citizenship_no_enc';
const LICENSE_PURPOSE = 'riders.license_no_enc';
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface DraftRow extends Row {
  id: string;
  user_id: string;
  status: RiderRegistration['status'];
  current_step: number;
  full_name: string | null;
  address_text: string | null;
  latitude: number | null;
  longitude: number | null;
  citizenship_no_enc: Buffer | null;
  license_no_enc: Buffer | null;
  license_expiry: string | null;
  vehicle_type: RiderRegistration['vehicleType'];
  vehicle_number: string | null;
  consent_version: string | null;
  consent_at: Date | null;
  submitted_at: Date | null;
  review_sla_due_at: Date | null;
  reviewed_at: Date | null;
  rejection_reason_code: RiderRegistration['rejectionReasonCode'];
  rejection_note: string | null;
  resubmit_count: number;
  rider_id: string | null;
  kyc_status: RiderRegistration['kycStatus'];
  created_at: Date;
  updated_at: Date;
}

const DRAFT_COLUMNS = `
  d.id, d.user_id, d.status, d.current_step, d.full_name, d.address_text,
  ST_Y(d.home_location::geometry) AS latitude,
  ST_X(d.home_location::geometry) AS longitude,
  d.citizenship_no_enc, d.license_no_enc,
  d.license_expiry::text AS license_expiry, d.vehicle_type, d.vehicle_number,
  d.consent_version, d.consent_at, d.submitted_at, d.review_sla_due_at,
  d.reviewed_at, d.rejection_reason_code, d.rejection_note, d.resubmit_count,
  r.id AS rider_id, r.kyc_status, d.created_at, d.updated_at`;

@Injectable()
export class RiderRedesignService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly config: AppConfig,
    private readonly uploads: UploadsService,
    private readonly dispatch: DispatchService,
  ) {}

  // ---- registration ----------------------------------------------------

  async getRegistration(caller: AuthenticatedUser): Promise<RiderRegistration> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const draft = await this.draftForUser(client, caller.id);
      if (draft === null) throw Errors.notFound('registration');
      return this.toRegistration(client, caller.id, draft);
    });
  }

  async saveDraft(
    caller: AuthenticatedUser,
    body: SaveRegistrationDraftBody,
  ): Promise<RiderRegistration> {
    this.requireRider(caller);
    const citizenship = this.canonical(body.citizenshipNumber, 'citizenshipNumber');
    const license = this.canonical(body.licenseNumber, 'licenseNumber');
    const vehicleNumber =
      body.vehicleNumber === undefined ? undefined : this.canonicalVehicle(body.vehicleNumber);
    if (body.licenseExpiry !== undefined) this.requireExpiry(body.licenseExpiry);
    return this.db.withTx(caller.id, async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [caller.id]);
      let draft = await this.draftForUser(client, caller.id, true);
      if (draft !== null && draft.status !== 'draft' && draft.status !== 'rejected') {
        throw new AppError('REGISTRATION_STATUS_CONFLICT', { status: draft.status });
      }
      await this.requireNoIdentityDuplicates(client, caller.id, {
        citizenshipHash:
          citizenship === undefined ? undefined : this.hash('rider-citizenship', citizenship),
        licenseHash: license === undefined ? undefined : this.hash('rider-license', license),
        vehicleNumber,
      });
      if (draft === null) {
        const { rows } = await client.query<{ id: string }>(
          'INSERT INTO rider_registration_drafts (user_id) VALUES ($1) RETURNING id',
          [caller.id],
        );
        draft = await this.draftForUser(client, caller.id, true);
        if (draft === null || rows[0] === undefined) throw Errors.internal();
      }
      await client.query(
        `UPDATE rider_registration_drafts SET
           status = 'draft',
           current_step = COALESCE($2, current_step),
           full_name = COALESCE($3, full_name),
           address_text = COALESCE($4, address_text),
           home_location = CASE WHEN $5::float8 IS NULL THEN home_location
             ELSE ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography END,
           citizenship_no_enc = COALESCE($7, citizenship_no_enc),
           citizenship_no_hash = COALESCE($8, citizenship_no_hash),
           license_no_enc = COALESCE($9, license_no_enc),
           license_no_hash = COALESCE($10, license_no_hash),
           license_expiry = COALESCE($11::date, license_expiry),
           vehicle_type = COALESCE($12::vehicle_type, vehicle_type),
           vehicle_number = COALESCE($13, vehicle_number),
           consent_version = COALESCE($14, consent_version),
           consent_at = CASE WHEN $14 IS NULL THEN consent_at ELSE now() END,
           rejection_reason_code = NULL, rejection_note = NULL
         WHERE id = $1`,
        [
          draft.id,
          body.currentStep ?? null,
          body.fullName ?? null,
          body.addressText ?? null,
          body.latitude ?? null,
          body.longitude ?? null,
          citizenship === undefined
            ? null
            : this.encryption.encrypt(CITIZENSHIP_PURPOSE, citizenship),
          citizenship === undefined ? null : this.hash('rider-citizenship', citizenship),
          license === undefined ? null : this.encryption.encrypt(LICENSE_PURPOSE, license),
          license === undefined ? null : this.hash('rider-license', license),
          body.licenseExpiry ?? null,
          body.vehicleType ?? null,
          vehicleNumber ?? null,
          body.consentVersion ?? null,
        ],
      );
      if (body.fullName !== undefined) {
        await client.query('UPDATE users SET full_name = $2 WHERE id = $1', [
          caller.id,
          body.fullName,
        ]);
      }
      const updated = await this.draftForUser(client, caller.id);
      if (updated === null) throw Errors.internal();
      return this.toRegistration(client, caller.id, updated);
    });
  }

  async attachDocument(
    caller: AuthenticatedUser,
    docType: string,
    body: AttachRegistrationDocumentBody,
  ): Promise<RiderRegistration> {
    this.requireRider(caller);
    if (!(RIDER_DOC_TYPES as readonly string[]).includes(docType)) {
      throw Errors.validation([{ field: 'docType', rule: 'invalid_doc_type' }]);
    }
    return this.db.withTx(caller.id, async (client) => {
      const draft = await this.draftForUser(client, caller.id, true);
      if (draft === null) throw Errors.notFound('registration');
      if (draft.status !== 'draft' && draft.status !== 'rejected') {
        throw new AppError('REGISTRATION_STATUS_CONFLICT', { status: draft.status });
      }
      const upload = await this.uploads.assertOwnedConfirmedUploadById(
        caller.id,
        'rider_document',
        body.uploadId,
        client,
        'uploadId',
      );
      await client.query(
        `INSERT INTO rider_registration_documents (draft_id, doc_type, file_key)
         VALUES ($1, $2::rider_doc_type, $3)
         ON CONFLICT (draft_id, doc_type)
         DO UPDATE SET file_key = EXCLUDED.file_key, status = 'pending',
                       reviewed_by = NULL, reviewed_at = NULL`,
        [draft.id, docType, upload.storage_key],
      );
      return this.toRegistration(client, caller.id, draft);
    });
  }

  /**
   * Submit (or resubmit after rejection): completeness + duplicate
   * judgement, then materialise/update the riders KYC profile as
   * `pending` with the SLA stamp, copy documents across, and audit.
   */
  async submitRegistration(
    caller: AuthenticatedUser,
    context: { ip?: string | null } = {},
  ): Promise<RiderRegistration> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const draft = await this.draftForUser(client, caller.id, true);
      if (draft === null) throw Errors.notFound('registration');
      if (draft.status !== 'draft' && draft.status !== 'rejected') {
        throw new AppError('REGISTRATION_STATUS_CONFLICT', { status: draft.status });
      }
      const docs = await this.draftDocuments(client, draft.id);
      const missing = missingRegistrationFields({
        fullName: draft.full_name,
        addressText: draft.address_text,
        hasHomeLocation: draft.latitude !== null,
        hasCitizenship: draft.citizenship_no_enc !== null,
        hasLicense: draft.license_no_enc !== null,
        licenseExpiry: draft.license_expiry,
        vehicleType: draft.vehicle_type,
        vehicleNumber: draft.vehicle_number,
        consentVersion: draft.consent_version,
        documentTypes: docs.map((d) => d.doc_type),
      });
      if (missing.length > 0) {
        throw new AppError('REGISTRATION_INCOMPLETE', {
          missing: missing.join(','),
          fields: missing.map((field) => ({ field, rule: 'required' })),
        });
      }
      if (draft.license_expiry !== null) this.requireExpiry(draft.license_expiry);
      const { rows: hashes } = await client.query<{
        citizenship_no_hash: Buffer;
        license_no_hash: Buffer;
      }>(
        'SELECT citizenship_no_hash, license_no_hash FROM rider_registration_drafts WHERE id = $1',
        [draft.id],
      );
      const hashRow = hashes[0];
      if (hashRow === undefined) throw Errors.internal();
      await this.requireNoIdentityDuplicates(client, caller.id, {
        citizenshipHash: hashRow.citizenship_no_hash,
        licenseHash: hashRow.license_no_hash,
        vehicleNumber: draft.vehicle_number ?? undefined,
      });

      const slaHours = await this.settingNum(client, 'rider_kyc_review_sla_hours', 48);
      const { rows: riderRows } = await client.query<{ id: string; kyc_status: string }>(
        `INSERT INTO riders (user_id, address_text, home_location,
             citizenship_no_enc, citizenship_no_hash, license_no_enc, license_no_hash,
             license_expiry, vehicle_type, vehicle_number, kyc_status, status,
             rider_commission_rate, per_delivery_bonus, kyc_submitted_at, kyc_sla_due_at)
         SELECT d.user_id, d.address_text, d.home_location,
             d.citizenship_no_enc, d.citizenship_no_hash, d.license_no_enc, d.license_no_hash,
             d.license_expiry, d.vehicle_type, d.vehicle_number, 'pending', 'offline',
             setting_num('default_rider_commission_pct', 85),
             setting_num('default_rider_per_delivery_bonus', 15),
             now(), now() + ($2 || ' hours')::interval
           FROM rider_registration_drafts d WHERE d.id = $1
         ON CONFLICT (user_id) DO UPDATE SET
             address_text = EXCLUDED.address_text,
             home_location = EXCLUDED.home_location,
             citizenship_no_enc = EXCLUDED.citizenship_no_enc,
             citizenship_no_hash = EXCLUDED.citizenship_no_hash,
             license_no_enc = EXCLUDED.license_no_enc,
             license_no_hash = EXCLUDED.license_no_hash,
             license_expiry = EXCLUDED.license_expiry,
             vehicle_type = EXCLUDED.vehicle_type,
             vehicle_number = EXCLUDED.vehicle_number,
             kyc_status = 'pending', status = 'offline',
             kyc_reviewed_by = NULL, kyc_reviewed_at = NULL,
             kyc_rejection_reason = NULL, kyc_rejection_reason_code = NULL,
             kyc_submitted_at = now(),
             kyc_sla_due_at = now() + ($2 || ' hours')::interval
         RETURNING id, kyc_status`,
        [draft.id, String(slaHours)],
      );
      const rider = riderRows[0];
      if (rider === undefined) throw Errors.internal();
      await client.query(
        `INSERT INTO rider_documents (rider_id, doc_type, file_key, status)
         SELECT $2, doc_type, file_key, 'pending'
           FROM rider_registration_documents WHERE draft_id = $1
         ON CONFLICT (rider_id, doc_type)
         DO UPDATE SET file_key = EXCLUDED.file_key, status = 'pending',
                       reviewed_by = NULL, reviewed_at = NULL`,
        [draft.id, rider.id],
      );
      const resubmitting = draft.status === 'rejected';
      await client.query(
        `UPDATE rider_registration_drafts SET
           status = 'submitted', current_step = 3, submitted_at = now(),
           review_sla_due_at = now() + ($2 || ' hours')::interval,
           reviewed_by = NULL, reviewed_at = NULL,
           rejection_reason_code = NULL, rejection_note = NULL,
           resubmit_count = resubmit_count + $3
         WHERE id = $1`,
        [draft.id, String(slaHours), resubmitting ? 1 : 0],
      );
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderRegistrationSubmit,
        entityType: 'registration',
        entityId: draft.id,
        data: { riderId: rider.id, resubmit: resubmitting, slaHours },
        ip: context.ip ?? null,
      });
      const updated = await this.draftForUser(client, caller.id);
      if (updated === null) throw Errors.internal();
      return this.toRegistration(client, caller.id, updated);
    });
  }

  // ---- packages ----------------------------------------------------------

  async listPackages(caller: AuthenticatedUser): Promise<AvailablePackages> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.requireOnlineRider(client, caller.id);
      await this.requireCodClear(client, rider.id);
      await this.sweepExpired(client);
      const minutes = await this.settingNum(client, 'package_reservation_minutes', 15);
      const maxActive = await this.settingNum(client, 'rider_max_active_packages', 2);
      const active = await this.activePackageCount(client, rider.id);
      const { rows } = await client.query<PackageRow>(
        `SELECT o.id AS order_id, o.order_number::text AS order_number,
                s.id AS store_id, s.name_en AS store_name_en, s.name_ne AS store_name_ne,
                s.address_text AS store_address_text,
                ST_Y(s.location::geometry) AS store_latitude,
                ST_X(s.location::geometry) AS store_longitude,
                o.delivery_address_text, o.delivery_distance_m,
                round(ST_Distance(r.current_location, s.location))::int AS distance_to_store_m,
                (SELECT count(*)::int FROM order_items i WHERE i.order_id = o.id) AS item_count,
                o.payment_method,
                CASE WHEN o.payment_method = 'cod' THEN o.total ELSE 0 END::numeric(12,2)::text AS cod_amount,
                o.delivery_fee::numeric(12,2)::text AS delivery_fee,
                o.ready_at,
                res.id AS reservation_id, res.status AS reservation_status,
                res.expires_at AS reservation_expires_at,
                c.commission_pct::text AS commission_pct,
                c.per_delivery_bonus::numeric(12,2)::text AS per_delivery_bonus,
                c.rule_id, rule.name_en AS rule_name_en, rule.name_ne AS rule_name_ne
           FROM orders o
           JOIN stores s ON s.id = o.store_id
           JOIN riders r ON r.id = $1
           LEFT JOIN package_reservations res
             ON res.order_id = o.id AND res.rider_id = $1
            AND res.status = 'reserved' AND res.expires_at > now()
           CROSS JOIN LATERAL resolve_rider_commission(
             $1, o.store_id, o.delivery_location, o.delivery_distance_m) c
           LEFT JOIN commission_rules rule ON rule.id = c.rule_id
          WHERE o.status = 'ready_for_pickup' AND o.rider_id IS NULL
            AND ST_Distance(r.current_location, s.location)
                <= setting_num('dispatch_radius_m', 5000)
            AND NOT EXISTS (SELECT 1 FROM package_reservations held
                             WHERE held.order_id = o.id AND held.rider_id <> $1
                               AND held.status = 'reserved' AND held.expires_at > now())
            AND NOT EXISTS (SELECT 1 FROM rider_assignments dropped
                             WHERE dropped.order_id = o.id AND dropped.rider_id = $1
                               AND dropped.cancel_reason = 'rider_drop')
          ORDER BY distance_to_store_m, o.ready_at NULLS LAST
          LIMIT 50`,
        [rider.id],
      );
      return {
        items: rows.map((row) => this.toPackage(row)),
        reservationMinutes: minutes,
        maxActivePackages: maxActive,
        activePackages: active,
      };
    });
  }

  async reservePackage(
    caller: AuthenticatedUser,
    orderId: string,
    context: { ip?: string | null } = {},
  ): Promise<PackageReservation> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    return this.db.withTx(
      caller.id,
      async (client) => {
        const rider = await this.requireOnlineRider(client, caller.id, true);
        await this.requireCodClear(client, rider.id);
        const order = await this.lockReadyOrder(client, orderId);
        await this.sweepExpired(client, orderId);
        const existing = await this.liveReservation(client, orderId);
        if (existing !== null) {
          if (existing.rider_id === rider.id) {
            return this.toReservation(client, existing, order);
          }
          throw new AppError('ASSIGNMENT_NOT_AVAILABLE', { reason: 'reserved' });
        }
        const maxActive = await this.settingNum(client, 'rider_max_active_packages', 2);
        const active = await this.activePackageCount(client, rider.id);
        if (active >= maxActive) {
          throw new AppError('PACKAGE_LIMIT_REACHED', {
            maxActivePackages: maxActive,
            activePackages: active,
          });
        }
        const minutes = await this.settingNum(client, 'package_reservation_minutes', 15);
        const { rows } = await client.query<ReservationRow>(
          `INSERT INTO package_reservations (order_id, rider_id, expires_at)
           VALUES ($1, $2, now() + ($3 || ' minutes')::interval)
           RETURNING id, order_id, rider_id, status, reserved_at, expires_at, confirmed_at`,
          [orderId, rider.id, String(minutes)],
        );
        const reservation = rows[0];
        if (reservation === undefined) throw Errors.internal();
        await this.claimAudit(client, orderId, rider.id, reservation.id, 'reserved', {
          minutes,
        });
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.packageReserve,
          entityType: 'package',
          entityId: orderId,
          data: { riderId: rider.id, reservationId: reservation.id, minutes },
          ip: context.ip ?? null,
        });
        return this.toReservation(client, reservation, order);
      },
      { retries: 2 },
    );
  }

  async confirmPackage(
    caller: AuthenticatedUser,
    orderId: string,
    context: { ip?: string | null } = {},
  ): Promise<PackageReservation> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    // Judge the hold first, in its own transaction, so an expired
    // hold is swept + audited even though confirm then refuses.
    const judgement = await this.db.withTx(caller.id, async (client) => {
      const rider = await this.requireOnlineRider(client, caller.id, true);
      await this.requireCodClear(client, rider.id);
      const { rows } = await client.query<ReservationRow>(
        `SELECT id, order_id, rider_id, status, reserved_at, expires_at, confirmed_at
           FROM package_reservations
          WHERE order_id = $1 AND rider_id = $2
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [orderId, rider.id],
      );
      const mine = rows[0] ?? null;
      if (mine === null) return { kind: 'none' as const };
      if (mine.status === 'confirmed') return { kind: 'confirmed' as const, reservation: mine };
      if (!isReservationLive(mine.status, mine.expires_at, new Date())) {
        if (mine.status === 'reserved') {
          await client.query(`UPDATE package_reservations SET status = 'expired' WHERE id = $1`, [
            mine.id,
          ]);
          await this.claimAudit(client, orderId, rider.id, mine.id, 'expired', {});
        }
        return { kind: 'expired' as const };
      }
      return { kind: 'live' as const, reservation: mine };
    });
    if (judgement.kind === 'none') {
      throw new AppError('ASSIGNMENT_NOT_AVAILABLE', { reason: 'no_reservation' });
    }
    if (judgement.kind === 'expired') {
      throw new AppError('PACKAGE_RESERVATION_EXPIRED', { orderId });
    }
    // The claim itself is the proven dispatch path (locks, triggers,
    // audit, notify); the reservation then flips to confirmed.
    const assignment = await this.dispatch.claim(caller, orderId, context);
    return this.db.withTx(caller.id, async (client) => {
      const { rows } = await client.query<ReservationRow>(
        `UPDATE package_reservations
            SET status = 'confirmed', confirmed_at = COALESCE(confirmed_at, now())
          WHERE id = $1
          RETURNING id, order_id, rider_id, status, reserved_at, expires_at, confirmed_at`,
        [judgement.reservation.id],
      );
      const reservation = rows[0] ?? judgement.reservation;
      await this.claimAudit(client, orderId, reservation.rider_id, reservation.id, 'confirmed', {
        assignmentId: assignment.id,
      });
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.packageConfirm,
        entityType: 'package',
        entityId: orderId,
        data: { riderId: reservation.rider_id, assignmentId: assignment.id },
        ip: context.ip ?? null,
      });
      const order = await this.orderFacts(client, orderId);
      const rendered = await this.toReservation(client, reservation, order);
      return { ...rendered, assignmentId: assignment.id };
    });
  }

  async releasePackage(
    caller: AuthenticatedUser,
    orderId: string,
    context: { ip?: string | null } = {},
  ): Promise<PackageReservation> {
    this.requireRider(caller);
    if (!UUID_SHAPE.test(orderId)) throw Errors.notFound('order');
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.riderForUser(client, caller.id);
      if (rider === null) throw Errors.notFound('rider');
      const { rows } = await client.query<ReservationRow>(
        `UPDATE package_reservations SET status = 'released', released_at = now()
          WHERE order_id = $1 AND rider_id = $2 AND status = 'reserved'
          RETURNING id, order_id, rider_id, status, reserved_at, expires_at, confirmed_at`,
        [orderId, rider.id],
      );
      const reservation = rows[0];
      if (reservation === undefined) throw Errors.notFound('reservation');
      await this.claimAudit(client, orderId, rider.id, reservation.id, 'released', {});
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.packageRelease,
        entityType: 'package',
        entityId: orderId,
        data: { riderId: rider.id, reason: 'rider_released' },
        ip: context.ip ?? null,
      });
      const order = await this.orderFacts(client, orderId);
      return this.toReservation(client, reservation, order);
    });
  }

  // ---- COD ledger / deposits ----------------------------------------------

  async codLedger(caller: AuthenticatedUser): Promise<CodLedger> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.riderForUser(client, caller.id);
      if (rider === null) throw Errors.notFound('rider');
      return this.ledgerFor(client, rider.id);
    });
  }

  async ledgerFor(client: TxClient, riderId: string): Promise<CodLedger> {
    const { rows } = await client.query<{
      cod_collected: string;
      cod_remitted: string;
      cod_outstanding: string;
      overdue: boolean;
      deadline: number;
      cap: string;
      enabled: boolean;
      pending: string;
    }>(
      `SELECT b.cod_collected::numeric(14,2)::text AS cod_collected,
              b.cod_remitted::numeric(14,2)::text AS cod_remitted,
              b.cod_outstanding::numeric(14,2)::text AS cod_outstanding,
              rider_cod_overdue($1) AS overdue,
              setting_num('cod_deposit_deadline_hour', 21)::int AS deadline,
              setting_num('cod_cap_amount', 5000)::numeric(12,2)::text AS cap,
              COALESCE((SELECT (value #>> '{}')::boolean FROM platform_settings
                         WHERE key = 'cod_overdue_auto_offline'), true) AS enabled,
              COALESCE((SELECT sum(amount) FROM cod_deposits
                         WHERE rider_id = $1 AND status = 'pending'), 0)
                ::numeric(14,2)::text AS pending
         FROM v_rider_balance b WHERE b.rider_id = $1`,
      [riderId],
    );
    const row = rows[0];
    if (row === undefined) throw Errors.notFound('rider');
    const { rows: days } = await client.query<{
      day: string;
      orders: number;
      collected: string;
      deposited: string;
      pending_deposit: string;
    }>(
      `SELECT day::text AS day, orders::int AS orders,
              collected::text AS collected, deposited::text AS deposited,
              pending_deposit::text AS pending_deposit
         FROM v_rider_cod_ledger_daily
        WHERE rider_id = $1
          AND day > (now() AT TIME ZONE 'Asia/Kathmandu')::date - 14
        ORDER BY day DESC`,
      [riderId],
    );
    const deposits = await this.depositsFor(client, riderId, 20);
    return {
      codCollected: row.cod_collected,
      codDeposited: row.cod_remitted,
      codHeld: row.cod_outstanding,
      codPendingDeposit: row.pending,
      overdue: row.overdue,
      depositDeadlineHour: row.deadline,
      capAmount: row.cap,
      autoOfflineEnabled: row.enabled,
      days: days.map((d) => ({
        day: d.day,
        orders: d.orders,
        collected: d.collected,
        deposited: d.deposited,
        pendingDeposit: d.pending_deposit,
      })),
      deposits,
    };
  }

  async submitCodDeposit(
    caller: AuthenticatedUser,
    body: CreateCodDepositBody,
    context: { ip?: string | null } = {},
  ): Promise<CodDeposit> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const rider = await this.riderForUser(client, caller.id, true);
      if (rider === null) throw Errors.notFound('rider');
      const existing = await this.depositByKey(client, rider.id, body.idempotencyKey);
      if (existing !== null) return existing;
      const ledger = await this.ledgerFor(client, rider.id);
      const verdict = judgeCodDeposit(body.amount, ledger.codHeld, ledger.codPendingDeposit);
      if (!verdict.ok) {
        throw new AppError('COD_REMITTANCE_EXCEEDS_OUTSTANDING', {
          reason: verdict.reason,
          codHeld: ledger.codHeld,
          codPendingDeposit: ledger.codPendingDeposit,
        });
      }
      let proofKey: string | null = null;
      if (body.proofUploadId !== undefined) {
        const upload = await this.uploads.assertOwnedConfirmedUploadById(
          caller.id,
          'rider_document',
          body.proofUploadId,
          client,
          'proofUploadId',
        );
        proofKey = upload.storage_key;
      }
      const { rows } = await client.query<DepositRow>(
        `INSERT INTO cod_deposits
           (rider_id, amount, method, proof_file_key, reference, submitted_by, idempotency_key)
         VALUES ($1, $2::numeric, $3, $4, $5, $6, $7)
         RETURNING ${DEPOSIT_COLUMNS}`,
        [
          rider.id,
          body.amount,
          body.method,
          proofKey,
          body.reference ?? null,
          caller.id,
          body.idempotencyKey,
        ],
      );
      const deposit = rows[0];
      if (deposit === undefined) throw Errors.internal();
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.codDepositSubmit,
        entityType: 'cod_deposit',
        entityId: deposit.id,
        data: { riderId: rider.id, amount: deposit.amount, method: deposit.method },
        ip: context.ip ?? null,
      });
      return toDeposit(deposit);
    });
  }

  async depositsFor(client: TxClient, riderId: string, limit: number): Promise<CodDeposit[]> {
    const { rows } = await client.query<DepositRow>(
      `SELECT ${DEPOSIT_COLUMNS} FROM cod_deposits
        WHERE rider_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [riderId, limit],
    );
    return rows.map(toDeposit);
  }

  // ---- helpers -------------------------------------------------------------

  private requireRider(caller: AuthenticatedUser): void {
    if (caller.role !== 'rider') throw Errors.forbidden();
  }

  private canonical(value: string | undefined, field: string): string | undefined {
    if (value === undefined) return undefined;
    const canonical = normalizeIdentityNumber(value);
    if (canonical === null) {
      throw Errors.validation([{ field, rule: 'invalid_identity_number' }]);
    }
    return canonical;
  }

  private canonicalVehicle(value: string): string {
    const canonical = normalizeVehicleNumber(value);
    if (canonical === null) {
      throw Errors.validation([{ field: 'vehicleNumber', rule: 'invalid_vehicle_number' }]);
    }
    return canonical;
  }

  private requireExpiry(expiry: string): void {
    if (!isCalendarDate(expiry) || !isAcceptableLicenseExpiry(expiry, kathmanduDate(new Date()))) {
      throw Errors.validation([{ field: 'licenseExpiry', rule: 'license_expired_or_too_far' }]);
    }
  }

  private hash(domain: string, canonical: string): Buffer {
    return Buffer.from(
      hmacSha256Hex(this.config.requireSecret('HMAC_KEY'), `${domain}|${canonical}`),
      'hex',
    );
  }

  private async requireNoIdentityDuplicates(
    client: TxClient,
    userId: string,
    values: {
      citizenshipHash?: Buffer;
      licenseHash?: Buffer;
      vehicleNumber?: string;
    },
  ): Promise<void> {
    const { rows } = await client.query<{
      citizenship: boolean;
      license: boolean;
      vehicle: boolean;
    }>(
      `SELECT
         EXISTS (SELECT 1 FROM riders r WHERE r.user_id <> $1
                   AND $2::bytea IS NOT NULL AND r.citizenship_no_hash = $2)
         OR EXISTS (SELECT 1 FROM rider_registration_drafts d WHERE d.user_id <> $1
                   AND d.status <> 'approved'
                   AND $2::bytea IS NOT NULL AND d.citizenship_no_hash = $2) AS citizenship,
         EXISTS (SELECT 1 FROM riders r WHERE r.user_id <> $1
                   AND $3::bytea IS NOT NULL AND r.license_no_hash = $3)
         OR EXISTS (SELECT 1 FROM rider_registration_drafts d WHERE d.user_id <> $1
                   AND d.status <> 'approved'
                   AND $3::bytea IS NOT NULL AND d.license_no_hash = $3) AS license,
         EXISTS (SELECT 1 FROM riders r WHERE r.user_id <> $1
                   AND $4::text IS NOT NULL AND r.vehicle_number = $4)
         OR EXISTS (SELECT 1 FROM rider_registration_drafts d WHERE d.user_id <> $1
                   AND d.status <> 'approved'
                   AND $4::text IS NOT NULL AND d.vehicle_number = $4) AS vehicle`,
      [
        userId,
        values.citizenshipHash ?? null,
        values.licenseHash ?? null,
        values.vehicleNumber ?? null,
      ],
    );
    const row = rows[0];
    if (row?.citizenship) throw new AppError('CITIZENSHIP_TAKEN');
    if (row?.license) throw new AppError('DRIVING_LICENSE_TAKEN');
    if (row?.vehicle) throw new AppError('VEHICLE_NUMBER_TAKEN');
  }

  private async draftForUser(
    client: TxClient,
    userId: string,
    lock = false,
  ): Promise<DraftRow | null> {
    const { rows } = await client.query<DraftRow>(
      `SELECT ${DRAFT_COLUMNS}
         FROM rider_registration_drafts d
         LEFT JOIN riders r ON r.user_id = d.user_id
        WHERE d.user_id = $1 ${lock ? 'FOR UPDATE OF d' : ''}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  private async draftDocuments(
    client: TxClient,
    draftId: string,
  ): Promise<
    {
      doc_type: RiderDocType;
      status: string;
      upload_id: string | null;
      created_at: Date;
      updated_at: Date;
    }[]
  > {
    const { rows } = await client.query<{
      doc_type: RiderDocType;
      status: string;
      upload_id: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT doc.doc_type, doc.status, fu.id AS upload_id, doc.created_at, doc.updated_at
         FROM rider_registration_documents doc
         LEFT JOIN file_uploads fu ON fu.storage_key = doc.file_key
        WHERE doc.draft_id = $1 ORDER BY doc.doc_type`,
      [draftId],
    );
    return rows;
  }

  private async toRegistration(
    client: TxClient,
    userId: string,
    draft: DraftRow,
  ): Promise<RiderRegistration> {
    const docs = await this.draftDocuments(client, draft.id);
    const required = requiredRegistrationDocuments(draft.vehicle_type);
    const present = new Set(docs.map((d) => d.doc_type));
    void userId;
    return {
      id: draft.id,
      status: draft.status,
      currentStep: draft.current_step,
      fullName: draft.full_name,
      addressText: draft.address_text,
      latitude: draft.latitude,
      longitude: draft.longitude,
      citizenshipNumberMasked: this.masked(draft.citizenship_no_enc, CITIZENSHIP_PURPOSE),
      licenseNumberMasked: this.masked(draft.license_no_enc, LICENSE_PURPOSE),
      licenseExpiry: draft.license_expiry,
      vehicleType: draft.vehicle_type,
      vehicleNumber: draft.vehicle_number,
      consentVersion: draft.consent_version,
      consentAt: draft.consent_at?.toISOString() ?? null,
      documents: docs.map((d) => ({
        docType: d.doc_type,
        status: d.status as RiderRegistration['documents'][number]['status'],
        uploadId: d.upload_id,
        createdAt: d.created_at.toISOString(),
        updatedAt: d.updated_at.toISOString(),
      })),
      requiredDocuments: required,
      missingDocuments: required.filter((docType) => !present.has(docType)),
      submittedAt: draft.submitted_at?.toISOString() ?? null,
      reviewSlaDueAt: draft.review_sla_due_at?.toISOString() ?? null,
      reviewedAt: draft.reviewed_at?.toISOString() ?? null,
      rejectionReasonCode: draft.rejection_reason_code,
      rejectionNote: draft.rejection_note,
      resubmitCount: draft.resubmit_count,
      riderId: draft.rider_id,
      kycStatus: draft.kyc_status,
      createdAt: draft.created_at.toISOString(),
      updatedAt: draft.updated_at.toISOString(),
    };
  }

  private masked(enc: Buffer | null, purpose: string): string | null {
    if (enc === null) return null;
    try {
      return maskIdentityNumber(this.encryption.decrypt(purpose, enc));
    } catch {
      return null;
    }
  }

  private async riderForUser(
    client: TxClient,
    userId: string,
    lock = false,
  ): Promise<{
    id: string;
    status: string;
    kyc_status: string;
    temporary_deleted: boolean;
  } | null> {
    const { rows } = await client.query<{
      id: string;
      status: string;
      kyc_status: string;
      temporary_deleted: boolean;
    }>(
      `SELECT r.id, r.status, r.kyc_status,
              (u.temporary_deleted_at IS NOT NULL) AS temporary_deleted
         FROM riders r
         JOIN users u ON u.id = r.user_id
        WHERE r.user_id = $1 ${lock ? 'FOR UPDATE OF r' : ''}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  private async requireOnlineRider(
    client: TxClient,
    userId: string,
    lock = false,
  ): Promise<{ id: string; status: string; kyc_status: string; temporary_deleted: boolean }> {
    const rider = await this.riderForUser(client, userId, lock);
    if (rider === null) throw Errors.notFound('rider');
    // Temporary-deleted (0035): no package list/reserve/confirm
    // until an admin restores the account.
    if (rider.temporary_deleted) throw Errors.accountSuspended();
    if (rider.kyc_status !== 'approved') {
      throw new AppError('KYC_REQUIRED', { kycStatus: rider.kyc_status });
    }
    if (rider.status === 'busy') throw new AppError('RIDER_BUSY');
    if (rider.status !== 'online') {
      throw new AppError('RIDER_OFFLINE', { riderStatus: rider.status });
    }
    return rider;
  }

  private async requireCodClear(client: TxClient, riderId: string): Promise<void> {
    const { rows } = await client.query<{ overdue: boolean; enabled: boolean; held: string }>(
      `SELECT rider_cod_overdue($1) AS overdue,
              COALESCE((SELECT (value #>> '{}')::boolean FROM platform_settings
                         WHERE key = 'cod_overdue_auto_offline'), true) AS enabled,
              COALESCE((SELECT cod_outstanding::text FROM v_rider_balance
                         WHERE rider_id = $1), '0.00') AS held`,
      [riderId],
    );
    if (rows[0]?.overdue && rows[0]?.enabled) {
      throw new AppError('COD_OVERDUE', { codHeld: rows[0].held });
    }
  }

  private async settingNum(client: TxClient, key: string, fallback: number): Promise<number> {
    const { rows } = await client.query<{ value: string }>(
      `SELECT setting_num($1, $2)::text AS value`,
      [key, fallback],
    );
    return Number(rows[0]?.value ?? fallback);
  }

  private async sweepExpired(client: TxClient, orderId?: string): Promise<void> {
    await client.query(
      `UPDATE package_reservations SET status = 'expired'
        WHERE status = 'reserved' AND expires_at <= now()
          AND ($1::uuid IS NULL OR order_id = $1)`,
      [orderId ?? null],
    );
  }

  private async activePackageCount(client: TxClient, riderId: string): Promise<number> {
    const { rows } = await client.query<{ count: number }>(
      `SELECT (
         (SELECT count(*) FROM package_reservations
           WHERE rider_id = $1 AND status = 'reserved' AND expires_at > now())
         + (SELECT count(*) FROM orders
             WHERE rider_id = $1 AND status IN ('rider_assigned', 'picked_up'))
       )::int AS count`,
      [riderId],
    );
    return rows[0]?.count ?? 0;
  }

  private async lockReadyOrder(
    client: TxClient,
    orderId: string,
  ): Promise<{ order_number: string; status: string; rider_id: string | null }> {
    const { rows } = await client.query<{
      order_number: string;
      status: string;
      rider_id: string | null;
    }>(
      `SELECT order_number::text AS order_number, status, rider_id
         FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId],
    );
    const order = rows[0];
    if (order === undefined) throw Errors.notFound('order');
    if (order.status !== 'ready_for_pickup' || order.rider_id !== null) {
      throw new AppError('ASSIGNMENT_NOT_AVAILABLE', { orderStatus: order.status });
    }
    return order;
  }

  private async orderFacts(
    client: TxClient,
    orderId: string,
  ): Promise<{ order_number: string; status: string; rider_id: string | null }> {
    const { rows } = await client.query<{
      order_number: string;
      status: string;
      rider_id: string | null;
    }>(`SELECT order_number::text AS order_number, status, rider_id FROM orders WHERE id = $1`, [
      orderId,
    ]);
    const order = rows[0];
    if (order === undefined) throw Errors.notFound('order');
    return order;
  }

  private async liveReservation(client: TxClient, orderId: string): Promise<ReservationRow | null> {
    const { rows } = await client.query<ReservationRow>(
      `SELECT id, order_id, rider_id, status, reserved_at, expires_at, confirmed_at
         FROM package_reservations
        WHERE order_id = $1 AND status = 'reserved' AND expires_at > now()
        FOR UPDATE`,
      [orderId],
    );
    return rows[0] ?? null;
  }

  private async claimAudit(
    client: TxClient,
    orderId: string,
    riderId: string,
    reservationId: string,
    action: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO package_claim_audit (order_id, rider_id, reservation_id, action, detail)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [orderId, riderId, reservationId, action, JSON.stringify(detail)],
    );
  }

  private async breakdownFor(
    client: TxClient,
    riderId: string,
    orderId: string,
  ): Promise<EarningBreakdown> {
    const { rows } = await client.query<{
      delivery_fee: string;
      commission_pct: string;
      per_delivery_bonus: string;
      rule_id: string | null;
      rule_name_en: string | null;
      rule_name_ne: string | null;
    }>(
      `SELECT o.delivery_fee::numeric(12,2)::text AS delivery_fee,
              c.commission_pct::text AS commission_pct,
              c.per_delivery_bonus::numeric(12,2)::text AS per_delivery_bonus,
              c.rule_id, rule.name_en AS rule_name_en, rule.name_ne AS rule_name_ne
         FROM orders o
         CROSS JOIN LATERAL resolve_rider_commission(
           $1, o.store_id, o.delivery_location, o.delivery_distance_m) c
         LEFT JOIN commission_rules rule ON rule.id = c.rule_id
        WHERE o.id = $2`,
      [riderId, orderId],
    );
    const row = rows[0];
    if (row === undefined) throw Errors.notFound('order');
    return {
      ...earningBreakdown(row.delivery_fee, row.commission_pct, row.per_delivery_bonus),
      ruleId: row.rule_id,
      ruleNameEn: row.rule_name_en,
      ruleNameNe: row.rule_name_ne,
    };
  }

  private async toReservation(
    client: TxClient,
    reservation: ReservationRow,
    order: { order_number: string },
  ): Promise<PackageReservation> {
    const { rows } = await client.query<{
      store_latitude: number;
      store_longitude: number;
      store_name_en: string;
    }>(
      `SELECT ST_Y(s.location::geometry) AS store_latitude,
              ST_X(s.location::geometry) AS store_longitude, s.name_en AS store_name_en
         FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1`,
      [reservation.order_id],
    );
    const store = rows[0];
    return {
      id: reservation.id,
      orderId: reservation.order_id,
      orderNumber: order.order_number,
      status: reservation.status as PackageReservation['status'],
      reservedAt: reservation.reserved_at.toISOString(),
      expiresAt: reservation.expires_at.toISOString(),
      secondsRemaining: Math.max(
        0,
        reservationSecondsRemaining(reservation.expires_at, new Date()),
      ),
      confirmedAt: reservation.confirmed_at?.toISOString() ?? null,
      assignmentId: null,
      earning: await this.breakdownFor(client, reservation.rider_id, reservation.order_id),
      mapDeepLink:
        store === undefined
          ? ''
          : mapDeepLink(store.store_latitude, store.store_longitude, store.store_name_en),
    };
  }

  private toPackage(row: PackageRow): AvailablePackage {
    const now = new Date();
    return {
      orderId: row.order_id,
      orderNumber: row.order_number,
      storeId: row.store_id,
      storeNameEn: row.store_name_en,
      storeNameNe: row.store_name_ne,
      storeAddressText: row.store_address_text,
      storeLatitude: row.store_latitude,
      storeLongitude: row.store_longitude,
      // Coarse area only before confirm-take: the first comma
      // segment (tole/area), never the full customer address.
      dropAreaText: row.delivery_address_text.split(',')[0]?.trim() ?? '',
      distanceToStoreM: row.distance_to_store_m,
      deliveryDistanceM: row.delivery_distance_m,
      itemCount: row.item_count,
      paymentMethod: row.payment_method,
      codAmount: row.cod_amount,
      readyAt: row.ready_at?.toISOString() ?? null,
      earning: {
        ...earningBreakdown(row.delivery_fee, row.commission_pct, row.per_delivery_bonus),
        ruleId: row.rule_id,
        ruleNameEn: row.rule_name_en,
        ruleNameNe: row.rule_name_ne,
      },
      reservation:
        row.reservation_id === null || row.reservation_expires_at === null
          ? null
          : {
              id: row.reservation_id,
              status: 'reserved',
              expiresAt: row.reservation_expires_at.toISOString(),
              secondsRemaining: Math.max(
                0,
                reservationSecondsRemaining(row.reservation_expires_at, now),
              ),
            },
      mapDeepLink: mapDeepLink(row.store_latitude, row.store_longitude, row.store_name_en),
    };
  }

  private async depositByKey(
    client: TxClient,
    riderId: string,
    key: string,
  ): Promise<CodDeposit | null> {
    const { rows } = await client.query<DepositRow>(
      `SELECT ${DEPOSIT_COLUMNS} FROM cod_deposits
        WHERE rider_id = $1 AND idempotency_key = $2`,
      [riderId, key],
    );
    return rows[0] === undefined ? null : toDeposit(rows[0]);
  }
}

interface ReservationRow extends Row {
  id: string;
  order_id: string;
  rider_id: string;
  status: string;
  reserved_at: Date;
  expires_at: Date;
  confirmed_at: Date | null;
}

interface PackageRow extends Row {
  order_id: string;
  order_number: string;
  store_id: string;
  store_name_en: string;
  store_name_ne: string;
  store_address_text: string;
  store_latitude: number;
  store_longitude: number;
  delivery_address_text: string;
  delivery_distance_m: number | null;
  distance_to_store_m: number;
  item_count: number;
  payment_method: string;
  cod_amount: string;
  delivery_fee: string;
  ready_at: Date | null;
  reservation_id: string | null;
  reservation_status: string | null;
  reservation_expires_at: Date | null;
  commission_pct: string;
  per_delivery_bonus: string;
  rule_id: string | null;
  rule_name_en: string | null;
  rule_name_ne: string | null;
}

export interface DepositRow extends Row {
  id: string;
  rider_id: string;
  amount: string;
  method: CodDeposit['method'];
  reference: string | null;
  proof_file_key: string | null;
  deposit_date: string;
  status: CodDeposit['status'];
  confirmed_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

export const DEPOSIT_COLUMNS = `
  id, rider_id, amount::numeric(12,2)::text AS amount, method, reference,
  proof_file_key, deposit_date::text AS deposit_date, status,
  confirmed_at, rejection_reason, created_at`;

export function toDeposit(row: DepositRow): CodDeposit {
  return {
    id: row.id,
    riderId: row.rider_id,
    amount: row.amount,
    method: row.method,
    reference: row.reference,
    hasProof: row.proof_file_key !== null,
    depositDate: row.deposit_date,
    status: row.status,
    confirmedAt: row.confirmed_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
  };
}
