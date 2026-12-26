import { Injectable, Logger } from '@nestjs/common';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type {
  CodDeposit,
  CommissionRule,
  CommissionRuleBody,
  CommissionRules,
  DecideCodDepositBody,
  RevealIdentity,
  RevealIdentityBody,
  RiderAdmin360,
  RiderAdminList,
  RiderAdminListQuery,
} from '../../openapi/schemas/redesign.schema.js';
import { DEPOSIT_COLUMNS, toDeposit, type DepositRow } from '../riders/redesign.service.js';
import { maskIdentityNumberLast3 } from '../riders/redesign.rules.js';

/**
 * Rider Admin (0030): the 360 list/detail over `v_rider_admin_360`,
 * masked identity numbers (last 3) with an audit-logged full reveal,
 * COD deposit reconciliation, and commission-rule management.
 * Admin role is the `kyc:review` permission in this codebase (roles
 * are the only permission system); every reveal writes its own
 * audit row before the value is returned, and the value itself is
 * never logged, audited or cached.
 */

const CITIZENSHIP_PURPOSE = 'riders.citizenship_no_enc';
const LICENSE_PURPOSE = 'riders.license_no_enc';
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Rider360Row extends Row {
  rider_id: string;
  user_id: string;
  full_name: string;
  phone: string;
  kyc_status: RiderAdmin360['kycStatus'];
  kyc_submitted_at: Date | null;
  kyc_sla_due_at: Date | null;
  kyc_rejection_reason_code: RiderAdmin360['rejectionReasonCode'];
  rider_status: RiderAdmin360['riderStatus'];
  vehicle_type: RiderAdmin360['vehicleType'];
  vehicle_number: string;
  license_expiry: string;
  address_text: string;
  citizenship_no_enc: Buffer;
  license_no_enc: Buffer;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: Date | null;
  location_age_seconds: number | null;
  current_order_id: string | null;
  current_order_number: string | null;
  current_order_status: RiderAdmin360['currentOrderStatus'];
  current_store_name_en: string | null;
  current_store_name_ne: string | null;
  rider_commission_rate: string;
  per_delivery_bonus: string;
  rating_avg: string;
  total_deliveries: number;
  earnings_total: string;
  earnings_today: string;
  cod_held: string;
  cod_pending_deposit: string;
  cod_overdue: boolean;
  net_payable: string;
  registration_status: RiderAdmin360['registrationStatus'];
  created_at: Date;
}

const RIDER_360_COLUMNS = `
  v.rider_id, v.user_id, v.full_name, v.phone, v.kyc_status,
  v.kyc_submitted_at, v.kyc_sla_due_at, v.kyc_rejection_reason_code,
  v.rider_status, v.vehicle_type, v.vehicle_number,
  v.license_expiry::text AS license_expiry, v.address_text,
  r.citizenship_no_enc, r.license_no_enc,
  v.latitude, v.longitude, v.location_updated_at, v.location_age_seconds,
  v.current_order_id, v.current_order_number::text AS current_order_number,
  v.current_order_status, v.current_store_name_en, v.current_store_name_ne,
  v.rider_commission_rate::text AS rider_commission_rate,
  v.per_delivery_bonus::numeric(12,2)::text AS per_delivery_bonus,
  v.rating_avg::text AS rating_avg, v.total_deliveries,
  v.earnings_total::text AS earnings_total, v.earnings_today::text AS earnings_today,
  v.cod_held::text AS cod_held, v.cod_pending_deposit::text AS cod_pending_deposit,
  v.cod_overdue, v.net_payable::text AS net_payable,
  v.registration_status, v.created_at`;

@Injectable()
export class RiderAdminService {
  private readonly logger = new Logger('RiderAdmin');

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
  ) {}

  async list(caller: AuthenticatedUser, query: RiderAdminListQuery): Promise<RiderAdminList> {
    this.assertAdmin(caller);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    // Temporary-deleted riders live in the trash section, not
    // the working rider list (0035) — also keeps them out of
    // any assignment picker built on this list.
    const where = `
      WHERE NOT EXISTS (SELECT 1 FROM users tu
                         WHERE tu.id = v.user_id
                           AND tu.temporary_deleted_at IS NOT NULL)
        AND ($1::kyc_status IS NULL OR v.kyc_status = $1)
        AND ($2::rider_status IS NULL OR v.rider_status = $2)
        AND ($3::boolean IS NULL OR v.cod_overdue = $3)
        AND ($4::text IS NULL OR v.full_name ILIKE '%' || $4 || '%'
             OR v.phone ILIKE '%' || $4 || '%'
             OR v.vehicle_number ILIKE '%' || $4 || '%')`;
    const params = [
      query.kycStatus ?? null,
      query.riderStatus ?? null,
      query.codOverdue ?? null,
      query.q ?? null,
    ];
    const [rows, totals, zones] = await Promise.all([
      this.db.query<Rider360Row>(
        `SELECT ${RIDER_360_COLUMNS}
           FROM v_rider_admin_360 v JOIN riders r ON r.id = v.rider_id
           ${where}
          ORDER BY v.cod_overdue DESC, v.kyc_sla_due_at NULLS LAST, v.created_at
          LIMIT $5 OFFSET $6`,
        [...params, limit, offset],
      ),
      this.db.query<{
        total: number;
        online: number;
        busy: number;
        kyc_pending: number;
        cod_overdue: number;
        cod_held_total: string;
        earnings_today_total: string;
      }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE v.rider_status = 'online')::int AS online,
                count(*) FILTER (WHERE v.rider_status = 'busy')::int AS busy,
                count(*) FILTER (WHERE v.kyc_status = 'pending')::int AS kyc_pending,
                count(*) FILTER (WHERE v.cod_overdue)::int AS cod_overdue,
                COALESCE(sum(v.cod_held), 0)::numeric(14,2)::text AS cod_held_total,
                COALESCE(sum(v.earnings_today), 0)::numeric(14,2)::text AS earnings_today_total
           FROM v_rider_admin_360 v ${where}`,
        params,
      ),
      this.db.query<{
        district: string | null;
        municipality: string | null;
        zone_name: string | null;
        stores: number;
        packages_active: number;
        delivered_today: number;
        rider_fees_today: string;
      }>(
        `SELECT district, municipality, zone_name, stores::int AS stores,
                packages_active::int AS packages_active,
                delivered_today::int AS delivered_today,
                rider_fees_today::text AS rider_fees_today
           FROM v_rider_zone_aggregates
          ORDER BY district, municipality, zone_name NULLS LAST`,
      ),
    ]);
    const total = totals[0];
    return {
      items: rows.map((row) => this.to360(row)),
      total: total?.total ?? 0,
      summary: {
        riders: total?.total ?? 0,
        online: total?.online ?? 0,
        busy: total?.busy ?? 0,
        kycPending: total?.kyc_pending ?? 0,
        codOverdue: total?.cod_overdue ?? 0,
        codHeldTotal: total?.cod_held_total ?? '0.00',
        earningsTodayTotal: total?.earnings_today_total ?? '0.00',
      },
      zones: zones.map((z) => ({
        district: z.district,
        municipality: z.municipality,
        zoneName: z.zone_name,
        stores: z.stores,
        packagesActive: z.packages_active,
        deliveredToday: z.delivered_today,
        riderFeesToday: z.rider_fees_today,
      })),
    };
  }

  async detail(caller: AuthenticatedUser, riderId: string): Promise<RiderAdmin360> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    const rows = await this.db.query<Rider360Row>(
      `SELECT ${RIDER_360_COLUMNS}
         FROM v_rider_admin_360 v JOIN riders r ON r.id = v.rider_id
        WHERE v.rider_id = $1`,
      [riderId],
    );
    const row = rows[0];
    if (row === undefined) throw Errors.notFound('rider');
    return this.to360(row);
  }

  /**
   * Full identity reveal: admin-only, audit row first (same
   * transaction as the read), value returned once and never stored
   * anywhere by this service.
   */
  async revealIdentity(
    caller: AuthenticatedUser,
    riderId: string,
    body: RevealIdentityBody,
    context: { ip?: string | null } = {},
  ): Promise<RevealIdentity> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(riderId)) throw Errors.notFound('rider');
    const purpose = body.field === 'citizenshipNumber' ? CITIZENSHIP_PURPOSE : LICENSE_PURPOSE;
    const column = body.field === 'citizenshipNumber' ? 'citizenship_no_enc' : 'license_no_enc';
    return this.db.withTx(caller.id, async (client) => {
      const { rows } = await client.query<{ enc: Buffer }>(
        `SELECT ${column} AS enc FROM riders WHERE id = $1 FOR SHARE`,
        [riderId],
      );
      const row = rows[0];
      if (row === undefined) throw Errors.notFound('rider');
      let value: string;
      try {
        value = this.encryption.decrypt(purpose, row.enc);
      } catch {
        // Seeded dummy bytes / lost key version: no value exists to
        // reveal. Name the rider + field only, never bytes.
        this.logger.warn(`rider ${riderId}: ${body.field} cannot be decrypted for reveal`);
        throw Errors.validation([{ field: body.field, rule: 'not_decryptable' }]);
      }
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderIdentityReveal,
        entityType: 'rider',
        entityId: riderId,
        data: {
          field: body.field,
          ...(body.reason === undefined ? {} : { reason: body.reason }),
        },
        ip: context.ip ?? null,
      });
      return {
        riderId,
        field: body.field,
        value,
        revealedAt: new Date().toISOString(),
      };
    });
  }

  // ---- COD reconciliation --------------------------------------------------

  async listCodDeposits(
    caller: AuthenticatedUser,
    status?: string,
  ): Promise<{ items: (CodDeposit & { riderName: string })[] }> {
    this.assertAdmin(caller);
    const rows = await this.db.query<DepositRow & { rider_name: string }>(
      `SELECT d.id, d.rider_id, d.amount::numeric(12,2)::text AS amount, d.method,
              d.reference, d.proof_file_key, d.deposit_date::text AS deposit_date,
              d.status, d.confirmed_at, d.rejection_reason, d.created_at,
              u.full_name AS rider_name
         FROM cod_deposits d
         JOIN riders r ON r.id = d.rider_id
         JOIN users u ON u.id = r.user_id
        WHERE ($1::text IS NULL OR d.status = $1)
        ORDER BY d.created_at DESC LIMIT 100`,
      [status ?? null],
    );
    return {
      items: rows.map((row) => ({ ...toDeposit(row), riderName: row.rider_name })),
    };
  }

  async confirmCodDeposit(
    caller: AuthenticatedUser,
    depositId: string,
    context: { ip?: string | null } = {},
  ): Promise<CodDeposit> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(depositId)) throw Errors.notFound('cod_deposit');
    return this.db.withTx(caller.id, async (client) => {
      const deposit = await this.lockDeposit(client, depositId);
      if (deposit.status !== 'pending') {
        throw new AppError('COD_DEPOSIT_STATUS_CONFLICT', { status: deposit.status });
      }
      // Confirmation writes the remittance (negative paid payout);
      // the 0014 guard bounds it at cash actually held, under the
      // rider row lock, so reconciliation cannot invent money.
      const { rows: payouts } = await client.query<{ id: string }>(
        `INSERT INTO rider_payouts (rider_id, amount, status, method, reference, processed_by, processed_at)
         VALUES ($1, -$2::numeric, 'paid', $3, $4, $5, now())
         RETURNING id`,
        [
          deposit.rider_id,
          deposit.amount,
          deposit.method,
          deposit.reference ?? `cod-deposit:${deposit.id}`,
          caller.id,
        ],
      );
      const { rows } = await client.query<DepositRow>(
        `UPDATE cod_deposits
            SET status = 'confirmed', confirmed_by = $2, confirmed_at = now(),
                payout_id = $3
          WHERE id = $1
          RETURNING ${DEPOSIT_COLUMNS}`,
        [depositId, caller.id, payouts[0]?.id ?? null],
      );
      const updated = rows[0];
      if (updated === undefined) throw Errors.internal();
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.codDepositConfirm,
        entityType: 'cod_deposit',
        entityId: depositId,
        data: { riderId: deposit.rider_id, amount: deposit.amount, method: deposit.method },
        ip: context.ip ?? null,
      });
      return toDeposit(updated);
    });
  }

  async rejectCodDeposit(
    caller: AuthenticatedUser,
    depositId: string,
    body: DecideCodDepositBody,
    context: { ip?: string | null } = {},
  ): Promise<CodDeposit> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(depositId)) throw Errors.notFound('cod_deposit');
    if (body.reason === undefined) {
      throw Errors.validation([{ field: 'reason', rule: 'required' }]);
    }
    return this.db.withTx(caller.id, async (client) => {
      const deposit = await this.lockDeposit(client, depositId);
      if (deposit.status !== 'pending') {
        throw new AppError('COD_DEPOSIT_STATUS_CONFLICT', { status: deposit.status });
      }
      const { rows } = await client.query<DepositRow>(
        `UPDATE cod_deposits SET status = 'rejected', rejection_reason = $2
          WHERE id = $1 RETURNING ${DEPOSIT_COLUMNS}`,
        [depositId, body.reason],
      );
      const updated = rows[0];
      if (updated === undefined) throw Errors.internal();
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.codDepositReject,
        entityType: 'cod_deposit',
        entityId: depositId,
        data: { riderId: deposit.rider_id, amount: deposit.amount, reason: body.reason },
        ip: context.ip ?? null,
      });
      return toDeposit(updated);
    });
  }

  // ---- commission rules ------------------------------------------------------

  async listCommissionRules(caller: AuthenticatedUser): Promise<CommissionRules> {
    this.assertAdmin(caller);
    const rows = await this.db.query<CommissionRuleRow>(
      `SELECT ${RULE_COLUMNS} FROM commission_rules
        ORDER BY is_default DESC, priority DESC, created_at`,
    );
    return { items: rows.map(toRule) };
  }

  async createCommissionRule(
    caller: AuthenticatedUser,
    body: CommissionRuleBody,
    context: { ip?: string | null } = {},
  ): Promise<CommissionRule> {
    this.assertAdmin(caller);
    this.judgeRuleBody(body);
    return this.db.withTx(caller.id, async (client) => {
      const { rows } = await client.query<CommissionRuleRow>(
        `INSERT INTO commission_rules
           (name_en, name_ne, zone_name, min_distance_m, max_distance_m,
            peak_start_hour, peak_end_hour, commission_pct, per_delivery_bonus,
            priority, is_active, starts_at, ends_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::numeric,$9::numeric,$10,$11,$12,$13,$14)
         RETURNING ${RULE_COLUMNS}`,
        [...ruleParams(body), caller.id],
      );
      const rule = rows[0];
      if (rule === undefined) throw Errors.internal();
      await this.auditRule(client, caller, rule, context);
      return toRule(rule);
    });
  }

  async updateCommissionRule(
    caller: AuthenticatedUser,
    ruleId: string,
    body: CommissionRuleBody,
    context: { ip?: string | null } = {},
  ): Promise<CommissionRule> {
    this.assertAdmin(caller);
    if (!UUID_SHAPE.test(ruleId)) throw Errors.notFound('commission_rule');
    this.judgeRuleBody(body);
    return this.db.withTx(caller.id, async (client) => {
      const { rows } = await client.query<CommissionRuleRow>(
        `UPDATE commission_rules SET
           name_en = $2, name_ne = $3, zone_name = $4, min_distance_m = $5,
           max_distance_m = $6, peak_start_hour = $7, peak_end_hour = $8,
           commission_pct = $9::numeric, per_delivery_bonus = $10::numeric,
           priority = $11, is_active = $12, starts_at = $13, ends_at = $14
         WHERE id = $1
         RETURNING ${RULE_COLUMNS}`,
        [ruleId, ...ruleParams(body)],
      );
      const rule = rows[0];
      if (rule === undefined) throw Errors.notFound('commission_rule');
      await this.auditRule(client, caller, rule, context);
      return toRule(rule);
    });
  }

  // ---- helpers ---------------------------------------------------------------

  private assertAdmin(caller: AuthenticatedUser): void {
    if (caller.role !== 'admin') throw Errors.forbidden();
  }

  private judgeRuleBody(body: CommissionRuleBody): void {
    const pct = Number(body.commissionPct);
    if (!(pct >= 0 && pct <= 100)) {
      throw Errors.validation([{ field: 'commissionPct', rule: 'out_of_range' }]);
    }
    if (
      body.minDistanceM != null &&
      body.maxDistanceM != null &&
      body.maxDistanceM <= body.minDistanceM
    ) {
      throw Errors.validation([{ field: 'maxDistanceM', rule: 'must_exceed_min' }]);
    }
    if ((body.peakStartHour == null) !== (body.peakEndHour == null)) {
      throw Errors.validation([{ field: 'peakStartHour', rule: 'peak_window_pair' }]);
    }
    if (
      body.peakStartHour != null &&
      body.peakEndHour != null &&
      body.peakEndHour <= body.peakStartHour
    ) {
      throw Errors.validation([{ field: 'peakEndHour', rule: 'must_exceed_start' }]);
    }
  }

  private async auditRule(
    client: TxClient,
    caller: AuthenticatedUser,
    rule: CommissionRuleRow,
    context: { ip?: string | null },
  ): Promise<void> {
    await this.audit.record(client, {
      actorUserId: caller.id,
      action: AUDIT_ACTIONS.commissionRuleUpdate,
      entityType: 'commission_rule',
      entityId: rule.id,
      data: {
        commissionPct: rule.commission_pct,
        perDeliveryBonus: rule.per_delivery_bonus,
        isActive: rule.is_active,
        isDefault: rule.is_default,
      },
      ip: context.ip ?? null,
    });
  }

  private async lockDeposit(client: TxClient, depositId: string): Promise<DepositRow> {
    const { rows } = await client.query<DepositRow>(
      `SELECT ${DEPOSIT_COLUMNS} FROM cod_deposits WHERE id = $1 FOR UPDATE`,
      [depositId],
    );
    const deposit = rows[0];
    if (deposit === undefined) throw Errors.notFound('cod_deposit');
    return deposit;
  }

  private maskedLast3(enc: Buffer, purpose: string): string | null {
    try {
      return maskIdentityNumberLast3(this.encryption.decrypt(purpose, enc));
    } catch {
      return null;
    }
  }

  private to360(row: Rider360Row): RiderAdmin360 {
    return {
      riderId: row.rider_id,
      userId: row.user_id,
      fullName: row.full_name,
      phone: row.phone,
      kycStatus: row.kyc_status,
      kycSubmittedAt: row.kyc_submitted_at?.toISOString() ?? null,
      kycSlaDueAt: row.kyc_sla_due_at?.toISOString() ?? null,
      kycSlaBreached:
        row.kyc_status === 'pending' &&
        row.kyc_sla_due_at !== null &&
        row.kyc_sla_due_at.getTime() < Date.now(),
      rejectionReasonCode: row.kyc_rejection_reason_code,
      riderStatus: row.rider_status,
      vehicleType: row.vehicle_type,
      vehicleNumber: row.vehicle_number,
      licenseExpiry: row.license_expiry,
      addressText: row.address_text,
      citizenshipNumberMasked: this.maskedLast3(row.citizenship_no_enc, CITIZENSHIP_PURPOSE),
      licenseNumberMasked: this.maskedLast3(row.license_no_enc, LICENSE_PURPOSE),
      latitude: row.latitude,
      longitude: row.longitude,
      locationUpdatedAt: row.location_updated_at?.toISOString() ?? null,
      locationAgeSeconds: row.location_age_seconds,
      currentOrderId: row.current_order_id,
      currentOrderNumber: row.current_order_number,
      currentOrderStatus: row.current_order_status,
      currentStoreNameEn: row.current_store_name_en,
      currentStoreNameNe: row.current_store_name_ne,
      commissionPct: row.rider_commission_rate,
      perDeliveryBonus: row.per_delivery_bonus,
      ratingAvg: row.rating_avg,
      totalDeliveries: row.total_deliveries,
      earningsTotal: row.earnings_total,
      earningsToday: row.earnings_today,
      codHeld: row.cod_held,
      codPendingDeposit: row.cod_pending_deposit,
      codOverdue: row.cod_overdue,
      netPayable: row.net_payable,
      registrationStatus: row.registration_status,
      createdAt: row.created_at.toISOString(),
    };
  }
}

interface CommissionRuleRow extends Row {
  id: string;
  name_en: string;
  name_ne: string;
  zone_name: string | null;
  min_distance_m: number | null;
  max_distance_m: number | null;
  peak_start_hour: number | null;
  peak_end_hour: number | null;
  commission_pct: string;
  per_delivery_bonus: string;
  priority: number;
  is_default: boolean;
  is_active: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const RULE_COLUMNS = `
  id, name_en, name_ne, zone_name, min_distance_m, max_distance_m,
  peak_start_hour, peak_end_hour, commission_pct::text AS commission_pct,
  per_delivery_bonus::numeric(12,2)::text AS per_delivery_bonus,
  priority, is_default, is_active, starts_at, ends_at, created_at, updated_at`;

function ruleParams(body: CommissionRuleBody): unknown[] {
  return [
    body.nameEn,
    body.nameNe,
    body.zoneName ?? null,
    body.minDistanceM ?? null,
    body.maxDistanceM ?? null,
    body.peakStartHour ?? null,
    body.peakEndHour ?? null,
    body.commissionPct,
    body.perDeliveryBonus,
    body.priority ?? 0,
    body.isActive ?? true,
    body.startsAt ?? null,
    body.endsAt ?? null,
  ];
}

function toRule(row: CommissionRuleRow): CommissionRule {
  return {
    id: row.id,
    nameEn: row.name_en,
    nameNe: row.name_ne,
    zoneName: row.zone_name,
    minDistanceM: row.min_distance_m,
    maxDistanceM: row.max_distance_m,
    peakStartHour: row.peak_start_hour,
    peakEndHour: row.peak_end_hour,
    commissionPct: row.commission_pct,
    perDeliveryBonus: row.per_delivery_bonus,
    priority: row.priority,
    isDefault: row.is_default,
    isActive: row.is_active,
    startsAt: row.starts_at?.toISOString() ?? null,
    endsAt: row.ends_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
