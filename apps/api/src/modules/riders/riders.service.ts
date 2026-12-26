import { Injectable, Logger } from '@nestjs/common';
import type { ValidationFieldError } from '@etarkari/shared/constants';
import { RIDER_DOC_TYPES, type RiderDocType } from '@etarkari/shared/enums';
// Value imports: injected classes, decorator metadata (ADR 0002).
import { AUDIT_ACTIONS, AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import { AppConfig } from '../../config/config.module.js';
import { EncryptionService } from '../../crypto/crypto.module.js';
import { hmacSha256Hex } from '../../crypto/hex.js';
import { DbService, type TxClient } from '../../db/db.service.js';
import type {
  AttachRiderDocumentBody,
  CreateRiderBody,
  RiderAvailability,
  RiderLocationBody,
  RiderLocationResponse,
  RiderOnlineBody,
  RiderProfile,
  UpdateRiderBody,
} from '../../openapi/schemas/rider.schema.js';
import { UploadsService } from '../uploads/uploads.service.js';
import {
  LOCATION_HISTORY_THROTTLE_SECONDS,
  ONLINE_LOCATION_MAX_AGE_MINUTES,
  assertKycApproved,
  isAcceptableLicenseExpiry,
  isCalendarDate,
  isLicenseExpiredOn,
  isLocationFresh,
  kathmanduDate,
  maskIdentityNumber,
  normalizeIdentityNumber,
  normalizeVehicleNumber,
} from './rider.rules.js';
import { RidersRepository, type RiderDocumentRow, type RiderRow } from './riders.repository.js';

/**
 * Rider onboarding (T6.01), recorded in `docs/phase6-notes.md` §1.
 *
 * The account already holds the rider role — chosen at OTP signup
 * (T2.12), immutable thereafter — so onboarding creates the KYC
 * profile, it does not grant the role. A customer/store/admin
 * caller is refused by the role guard (403) before this service;
 * `requireRider` restates it for direct callers, and the DB
 * `assert_user_role` trigger is the backstop (`ROLE_MISMATCH`).
 *
 * Decisions where the roadmap was silent:
 *
 *   1. **Identity numbers: canonicalise, encrypt, HMAC.** The
 *      canonical form (separators stripped, uppercased) is
 *      AES-256-GCM encrypted through the MFA `EncryptionService`
 *      with a per-column purpose (`riders.citizenship_no_enc` /
 *      `riders.license_no_enc`), and the duplicate column is
 *      `HMAC-SHA256(HMAC_KEY, "rider-citizenship|<canonical>")`
 *      (likewise `rider-license|…`) as raw bytes — domain-separated
 *      so the two columns never share a hash for the same digits.
 *      Duplicates are pre-checked and answered with the field's
 *      own 409 naming no owner; the hash uniques are the race
 *      backstop, mapped to the same codes. Responses carry masked
 *      last-4 only, decrypted at read time; the number is never
 *      logged (logger redaction), audited or returned.
 *   2. **PATCH may change identity numbers** (typo correction,
 *      rejected-rider resubmission): re-encrypt + re-hash, same
 *      duplicate 409s, keeping your own number is not a duplicate.
 *      Changing identity/vehicle/license fields — or attaching /
 *      replacing a document — on a non-`pending` profile returns
 *      KYC to `pending`, clears the review stamps/reason and
 *      forces `offline` in the same statement: approval was given
 *      for the old facts, and `chk_online_requires_kyc` must never
 *      be violated mid-change. Address/home-pin changes alone
 *      never reset KYC. A same-value PATCH is a no-op.
 *   3. **Documents attach by upload id** (the T5.06 pattern) at
 *      `PUT /me/rider/documents/:docType`, replace semantics: one
 *      per docType (`UNIQUE(rider_id, doc_type)`), replacement
 *      resets that document to `pending`. Re-attaching the upload
 *      already attached is an idempotent no-op (no KYC reset), so
 *      a client retry cannot knock an approved rider offline.
 *      Foreign/unconfirmed/wrong-purpose uploads are the one 422.
 *   4. **Audit ownership** (§3 rule 8, the store precedent): the
 *      DB trigger owns `riders.insert` and `riders.update` for
 *      kyc/commission/bonus/expiry/vehicle-number changes, so
 *      there is no API `rider.onboard`; the API writes
 *      `rider.update` (changed field names / document type only)
 *      for a PATCH the trigger cannot see, and for every document
 *      attach (`rider_documents` has no trigger).
 *   5. **Commission is seeded, not chosen**: copied from
 *      `default_rider_commission_pct` at onboarding (the store
 *      pattern); admin edits are T6.02.
 *
 * Availability + location (T6.03) decisions, §3 of the notes:
 *
 *   6. **Online needs KYC + a fresh pin.** The body may carry the
 *      pin (one tap, one GPS fix, one call — recorded like a ping
 *      before the flip); without one, the last ping must be
 *      within 5 minutes, else 422 `LOCATION_REQUIRED`. Not
 *      onboarded is 404 (the profile does not exist); pending /
 *      rejected / expired KYC is 403 `KYC_REQUIRED`, and an
 *      approved rider whose licence date has passed is the same
 *      403 (`kycStatus: 'expired'`) even before the nightly job
 *      flips the row. Already-online is an idempotent success;
 *      `busy` refuses with 409 `RIDER_BUSY` — flipping busy back
 *      to online would invite dispatch mid-delivery.
 *   7. **Offline refuses mid-delivery, cancels open offers.**
 *      `busy`, an assigned/picked-up order, or an accepted
 *      assignment on one is 409 `RIDER_BUSY` (either signal, so
 *      an inconsistent row cannot be walked away from). Open
 *      (`offered`) assignments cancel in the same transaction:
 *      they were offered because the rider was online, and the
 *      accept trigger does not re-check availability.
 *      Already-offline is an idempotent success.
 *   8. **Pings need approved KYC, any availability.** Offline
 *      pinging is allowed (pre-online positioning, so the online
 *      call that follows needs no body), busy pinging is the
 *      delivery trail; a pending/rejected rider's precise
 *      location is never collected at all. An expired rider with
 *      a delivery still in hand (the job forced them offline)
 *      keeps pinging until it ends, so tracking does not go
 *      dark mid-order. Every ping updates
 *      the current pin; retained history appends at most once
 *      per 30 s, judged in the database. Pings are never audited
 *      and never logged (volume and privacy) — history is the
 *      record. Online/offline transitions audit `rider.online` /
 *      `rider.offline` (the DB trigger does not watch `status`),
 *      carrying no coordinates.
 */

const CITIZENSHIP_PURPOSE = 'riders.citizenship_no_enc';
const LICENSE_PURPOSE = 'riders.license_no_enc';

@Injectable()
export class RidersService {
  private readonly logger = new Logger('Riders');
  private readonly warnedUndecryptable = new Set<string>();

  constructor(
    private readonly db: DbService,
    private readonly repo: RidersRepository,
    private readonly audit: AuditService,
    private readonly encryption: EncryptionService,
    private readonly config: AppConfig,
    private readonly uploads: UploadsService,
  ) {}

  /** `POST /me/rider`: create the caller's KYC profile (201), `pending`/`offline`. */
  async onboard(
    caller: AuthenticatedUser,
    body: CreateRiderBody,
    _context: { ip?: string | null } = {},
  ): Promise<RiderProfile> {
    this.requireRider(caller);
    const citizenship = this.canonicalIdentity(body.citizenshipNumber, 'citizenshipNumber');
    const license = this.canonicalIdentity(body.licenseNumber, 'licenseNumber');
    const vehicleNumber = this.canonicalVehicle(body.vehicleNumber);
    this.requireAcceptableExpiry(body.licenseExpiry);
    const citizenshipHash = this.identityHash('rider-citizenship', citizenship);
    const licenseHash = this.identityHash('rider-license', license);

    const row = await this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      if ((await this.repo.findByUserId(client, caller.id)) !== null) {
        throw new AppError('RIDER_ALREADY_ONBOARDED');
      }
      await this.requireNoDuplicates(client, {
        citizenshipHash,
        licenseHash,
        vehicleNumber,
        exceptRiderId: null,
      });
      const commissionRate = await this.repo.defaultCommissionRate(client);
      // No API audit row: trg_audit_riders_i writes riders.insert
      // (enc/hash redacted) in this same transaction.
      return this.repo.insert(client, caller.id, {
        addressText: body.addressText,
        latitude: body.latitude,
        longitude: body.longitude,
        citizenshipEnc: this.encryption.encrypt(CITIZENSHIP_PURPOSE, citizenship),
        citizenshipHash,
        licenseEnc: this.encryption.encrypt(LICENSE_PURPOSE, license),
        licenseHash,
        licenseExpiry: body.licenseExpiry,
        vehicleType: body.vehicleType,
        vehicleNumber,
        commissionRate,
      });
    });
    return this.toProfile(row, []);
  }

  /** `GET /me/rider`: the caller's profile, or the one 404 before onboarding. */
  async getMine(caller: AuthenticatedUser): Promise<RiderProfile> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      const row = await this.repo.findByUserId(client, caller.id);
      if (row === null) throw Errors.notFound('rider');
      return this.toProfile(row, await this.repo.documents(client, row.id, caller.id));
    });
  }

  /** `PATCH /me/rider`: partial update; see decision 2 for the KYC reset. */
  async updateMine(
    caller: AuthenticatedUser,
    body: UpdateRiderBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderProfile> {
    this.requireRider(caller);
    const citizenship =
      body.citizenshipNumber === undefined
        ? undefined
        : this.canonicalIdentity(body.citizenshipNumber, 'citizenshipNumber');
    const license =
      body.licenseNumber === undefined
        ? undefined
        : this.canonicalIdentity(body.licenseNumber, 'licenseNumber');
    const vehicleNumber =
      body.vehicleNumber === undefined ? undefined : this.canonicalVehicle(body.vehicleNumber);
    if (body.licenseExpiry !== undefined) this.requireAcceptableExpiry(body.licenseExpiry);
    const citizenshipHash =
      citizenship === undefined ? undefined : this.identityHash('rider-citizenship', citizenship);
    const licenseHash =
      license === undefined ? undefined : this.identityHash('rider-license', license);

    return this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      const current = await this.repo.findByUserId(client, caller.id, true);
      if (current === null) throw Errors.notFound('rider');

      const changed: string[] = [];
      if (body.addressText !== undefined && body.addressText !== current.address_text) {
        changed.push('addressText');
      }
      if (
        body.latitude !== undefined &&
        body.longitude !== undefined &&
        (body.latitude !== current.latitude || body.longitude !== current.longitude)
      ) {
        changed.push('homeLocation');
      }
      const citizenshipChanged =
        citizenshipHash !== undefined && !citizenshipHash.equals(current.citizenship_no_hash);
      if (citizenshipChanged) changed.push('citizenshipNumber');
      const licenseChanged =
        licenseHash !== undefined && !licenseHash.equals(current.license_no_hash);
      if (licenseChanged) changed.push('licenseNumber');
      const expiryChanged =
        body.licenseExpiry !== undefined && body.licenseExpiry !== current.license_expiry;
      if (expiryChanged) changed.push('licenseExpiry');
      const vehicleTypeChanged =
        body.vehicleType !== undefined && body.vehicleType !== current.vehicle_type;
      if (vehicleTypeChanged) changed.push('vehicleType');
      const vehicleNumberChanged =
        vehicleNumber !== undefined && vehicleNumber !== current.vehicle_number;
      if (vehicleNumberChanged) changed.push('vehicleNumber');

      if (changed.length === 0) {
        return this.toProfile(current, await this.repo.documents(client, current.id, caller.id));
      }

      await this.requireNoDuplicates(client, {
        citizenshipHash: citizenshipChanged ? (citizenshipHash as Buffer) : null,
        licenseHash: licenseChanged ? (licenseHash as Buffer) : null,
        vehicleNumber: vehicleNumberChanged ? (vehicleNumber as string) : null,
        exceptRiderId: current.id,
      });

      const identityChanged =
        citizenshipChanged ||
        licenseChanged ||
        expiryChanged ||
        vehicleTypeChanged ||
        vehicleNumberChanged;
      const resetKyc = identityChanged && current.kyc_status !== 'pending';

      const updated = await this.repo.update(client, current.id, caller.id, {
        addressText: changed.includes('addressText') ? body.addressText : undefined,
        latitude: changed.includes('homeLocation') ? body.latitude : undefined,
        longitude: changed.includes('homeLocation') ? body.longitude : undefined,
        citizenshipEnc: citizenshipChanged
          ? this.encryption.encrypt(CITIZENSHIP_PURPOSE, citizenship as string)
          : undefined,
        citizenshipHash: citizenshipChanged ? citizenshipHash : undefined,
        licenseEnc: licenseChanged
          ? this.encryption.encrypt(LICENSE_PURPOSE, license as string)
          : undefined,
        licenseHash: licenseChanged ? licenseHash : undefined,
        licenseExpiry: expiryChanged ? body.licenseExpiry : undefined,
        vehicleType: vehicleTypeChanged ? body.vehicleType : undefined,
        vehicleNumber: vehicleNumberChanged ? vehicleNumber : undefined,
        resetKyc,
      });

      // The trigger audits expiry/vehicle-number/KYC changes as
      // riders.update; write the API row only when it cannot fire.
      if (!expiryChanged && !vehicleNumberChanged && !resetKyc) {
        await this.audit.record(client, {
          actorUserId: caller.id,
          action: AUDIT_ACTIONS.riderUpdate,
          entityType: 'rider',
          entityId: current.id,
          data: { changedFields: changed, kycReset: false },
          ip: context.ip ?? null,
        });
      }
      return this.toProfile(updated, await this.repo.documents(client, updated.id, caller.id));
    });
  }

  /**
   * `PUT /me/rider/documents/:docType`: attach-or-replace one KYC
   * document by upload id; answers the whole profile so the client
   * sees any KYC reset in the same response.
   */
  async attachDocument(
    caller: AuthenticatedUser,
    docType: string,
    body: AttachRiderDocumentBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderProfile> {
    this.requireRider(caller);
    if (!(RIDER_DOC_TYPES as readonly string[]).includes(docType)) {
      throw Errors.validation([{ field: 'docType', rule: 'invalid_doc_type' }]);
    }
    const type = docType as RiderDocType;

    return this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      const current = await this.repo.findByUserId(client, caller.id, true);
      if (current === null) throw Errors.notFound('rider');
      const upload = await this.uploads.assertOwnedConfirmedUploadById(
        caller.id,
        'rider_document',
        body.uploadId,
        client,
        'uploadId',
      );
      const existingKey = await this.repo.documentFileKey(client, current.id, type);
      if (existingKey === upload.storage_key) {
        // Idempotent re-attach of the same upload: no replace, no
        // KYC reset, no audit row.
        return this.toProfile(current, await this.repo.documents(client, current.id, caller.id));
      }
      const { replaced } = await this.repo.upsertDocument(
        client,
        current.id,
        type,
        upload.storage_key,
      );
      const resetKyc = current.kyc_status !== 'pending';
      const updated = resetKyc
        ? await this.repo.update(client, current.id, caller.id, { resetKyc: true })
        : current;
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderUpdate,
        entityType: 'rider',
        entityId: current.id,
        data: { changedFields: [`documents.${type}`], replaced, kycReset: resetKyc },
        ip: context.ip ?? null,
      });
      return this.toProfile(updated, await this.repo.documents(client, updated.id, caller.id));
    });
  }

  /**
   * `POST /me/rider/online`: go online (decision 6). The pin, when
   * sent, is recorded before the flip so `chk_online_has_location`
   * and `chk_online_requires_kyc` only ever see the final state.
   */
  async goOnline(
    caller: AuthenticatedUser,
    body: RiderOnlineBody,
    context: { ip?: string | null } = {},
  ): Promise<RiderAvailability> {
    this.requireRider(caller);
    const result = await this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      const current = await this.repo.findByUserId(client, caller.id, true);
      if (current === null) throw Errors.notFound('rider');
      // Temporary-deleted (stage-1 deletion, 0035): no work
      // until an admin restores the account. Sessions/login are
      // already blocked (suspended); this is the server-side
      // gate for a token minted before the trash move.
      if (current.temporary_deleted_at != null) throw Errors.accountSuspended();
      this.requireApprovedAndLicensed(current);
      if (current.status === 'busy') throw new AppError('RIDER_BUSY');
      // Overdue COD cash (0027) blocks going online until deposited;
      // an already-online rider is forced offline by the same rule.
      const { rows: cod } = await client.query<{
        overdue: boolean;
        enabled: boolean;
        held: string;
      }>(
        `SELECT rider_cod_overdue($1) AS overdue,
                COALESCE((SELECT (value #>> '{}')::boolean FROM platform_settings
                           WHERE key = 'cod_overdue_auto_offline'), true) AS enabled,
                COALESCE((SELECT cod_outstanding::text FROM v_rider_balance
                           WHERE rider_id = $1), '0.00') AS held`,
        [current.id],
      );
      if (cod[0]?.overdue && cod[0]?.enabled) {
        if (current.status === 'online') {
          await this.repo.setStatus(client, current.id, caller.id, 'offline');
          await this.audit.record(client, {
            actorUserId: caller.id,
            action: AUDIT_ACTIONS.riderOffline,
            entityType: 'rider',
            entityId: current.id,
            oldData: { status: 'online' },
            data: { status: 'offline', reason: 'cod_overdue' },
            ip: context.ip ?? null,
          });
        }
        // Commit the forced-offline flip first; throwing inside
        // the transaction would roll it back.
        return { codOverdueHeld: cod[0].held } as const;
      }

      let row = current;
      if (body.latitude !== undefined && body.longitude !== undefined) {
        await this.repo.recordLocation(
          client,
          current.id,
          body.latitude,
          body.longitude,
          LOCATION_HISTORY_THROTTLE_SECONDS,
        );
        row = (await this.repo.findByUserId(client, caller.id)) ?? current;
      } else if (
        row.current_latitude === null ||
        !isLocationFresh(row.location_updated_at, new Date())
      ) {
        throw new AppError('LOCATION_REQUIRED', {
          maxLocationAgeMinutes: ONLINE_LOCATION_MAX_AGE_MINUTES,
        });
      }

      if (row.status === 'online') return this.toAvailability(row);
      const updated = await this.repo.setStatus(client, row.id, caller.id, 'online');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderOnline,
        entityType: 'rider',
        entityId: row.id,
        oldData: { status: row.status },
        data: { status: 'online' },
        ip: context.ip ?? null,
      });
      return this.toAvailability(updated);
    });
    if ('codOverdueHeld' in result) {
      throw new AppError('COD_OVERDUE', { codHeld: result.codOverdueHeld });
    }
    return result;
  }

  /**
   * `POST /me/rider/offline`: go offline (decision 7). No KYC
   * gate: a rider whose KYC was revoked mid-shift is already
   * forced offline by that path, and refusing offline to anyone
   * else would trap them online.
   */
  async goOffline(
    caller: AuthenticatedUser,
    context: { ip?: string | null } = {},
  ): Promise<RiderAvailability> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      const current = await this.repo.findByUserId(client, caller.id, true);
      if (current === null) throw Errors.notFound('rider');
      if (current.status === 'offline') return this.toAvailability(current);
      if (current.status === 'busy' || (await this.repo.hasActiveDelivery(client, current.id))) {
        throw new AppError('RIDER_BUSY');
      }
      const cancelledOffers = await this.repo.cancelOpenOffers(client, current.id);
      const updated = await this.repo.setStatus(client, current.id, caller.id, 'offline');
      await this.audit.record(client, {
        actorUserId: caller.id,
        action: AUDIT_ACTIONS.riderOffline,
        entityType: 'rider',
        entityId: current.id,
        oldData: { status: current.status },
        data: { status: 'offline', cancelledOffers },
        ip: context.ip ?? null,
      });
      return this.toAvailability(updated);
    });
  }

  /**
   * `POST /me/rider/location`: one ping (decision 8). Answers the
   * throttle state so the client can pace history-relevant pings
   * without guessing; current-location updates are never refused
   * for arriving early.
   */
  async recordLocation(
    caller: AuthenticatedUser,
    body: RiderLocationBody,
  ): Promise<RiderLocationResponse> {
    this.requireRider(caller);
    return this.db.withTx(caller.id, async (client) => {
      await this.repo.lockUser(client, caller.id);
      const current = await this.repo.findByUserId(client, caller.id, true);
      if (current === null) throw Errors.notFound('rider');
      // Approved riders ping in any availability. The one
      // exception: a rider the licence job expired mid-delivery
      // (forced offline, order still in hand) keeps pinging until
      // the delivery ends, so customer tracking does not go dark
      // on an order already moving; they still cannot go online
      // or take new work.
      const mayPing =
        current.kyc_status === 'approved' ||
        (current.kyc_status === 'expired' &&
          (await this.repo.hasActiveDelivery(client, current.id)));
      if (!mayPing) assertKycApproved(current.kyc_status);
      const recorded = await this.repo.recordLocation(
        client,
        current.id,
        body.latitude,
        body.longitude,
        LOCATION_HISTORY_THROTTLE_SECONDS,
      );
      return {
        status: current.status,
        latitude: recorded.latitude,
        longitude: recorded.longitude,
        locationUpdatedAt: recorded.location_updated_at.toISOString(),
        historyAppended: recorded.history_appended,
        nextHistoryAt: recorded.next_history_at.toISOString(),
      };
    });
  }

  /**
   * The online/ping gate: approved KYC and a licence date still
   * in the future. An approved-but-lapsed rider answers the same
   * 403 the job's flip would produce (`kycStatus: 'expired'`),
   * so the client shows the renew path either way; the row
   * itself is the job's to flip.
   */
  private requireApprovedAndLicensed(row: RiderRow): void {
    assertKycApproved(row.kyc_status);
    if (isLicenseExpiredOn(row.license_expiry, kathmanduDate(new Date()))) {
      throw new AppError('KYC_REQUIRED', { kycStatus: 'expired' });
    }
  }

  private toAvailability(row: RiderRow): RiderAvailability {
    return {
      status: row.status,
      kycStatus: row.kyc_status,
      latitude: row.current_latitude,
      longitude: row.current_longitude,
      locationUpdatedAt: row.location_updated_at?.toISOString() ?? null,
    };
  }

  /**
   * The KYC gate for T6.02/T6.03: the caller's profile, or 403
   * `KYC_REQUIRED` (pending/rejected/expired/not onboarded). Runs
   * inside the caller's transaction so the judgement and the work
   * it gates commit together.
   */
  async requireKycApproved(client: TxClient, userId: string): Promise<RiderRow> {
    const row = await this.repo.findByUserId(client, userId);
    assertKycApproved(row?.kyc_status);
    // assertKycApproved threw unless a profile exists and is approved.
    return row as RiderRow;
  }

  private requireRider(caller: AuthenticatedUser): void {
    if (caller.role !== 'rider') throw Errors.forbidden();
  }

  private canonicalIdentity(input: string, field: string): string {
    const canonical = normalizeIdentityNumber(input);
    if (canonical === null) {
      throw Errors.validation([{ field, rule: 'identity_number_invalid' }]);
    }
    return canonical;
  }

  private canonicalVehicle(input: string): string {
    const canonical = normalizeVehicleNumber(input);
    if (canonical === null) {
      throw Errors.validation([{ field: 'vehicleNumber', rule: 'vehicle_number_invalid' }]);
    }
    return canonical;
  }

  private requireAcceptableExpiry(expiry: string): void {
    const fields: ValidationFieldError[] = [];
    if (!isCalendarDate(expiry)) {
      fields.push({ field: 'licenseExpiry', rule: 'invalid_date' });
    } else if (!isAcceptableLicenseExpiry(expiry, kathmanduDate(new Date()))) {
      fields.push({ field: 'licenseExpiry', rule: 'license_expired_or_too_far' });
    }
    if (fields.length > 0) throw Errors.validation(fields);
  }

  /** Raw-byte HMAC for the unique hash column. The key never leaves config. */
  private identityHash(domain: string, canonical: string): Buffer {
    return Buffer.from(
      hmacSha256Hex(this.config.requireSecret('HMAC_KEY'), `${domain}|${canonical}`),
      'hex',
    );
  }

  private async requireNoDuplicates(
    client: TxClient,
    input: {
      citizenshipHash: Buffer | null;
      licenseHash: Buffer | null;
      vehicleNumber: string | null;
      exceptRiderId: string | null;
    },
  ): Promise<void> {
    const dup = await this.repo.duplicates(client, input);
    // Field order is the body's order; the answer names the field,
    // never the rider who already holds the value.
    if (dup.citizenship) throw new AppError('CITIZENSHIP_TAKEN');
    if (dup.license) throw new AppError('DRIVING_LICENSE_TAKEN');
    if (dup.vehicle) throw new AppError('VEHICLE_NUMBER_TAKEN');
  }

  /**
   * Masked last-4, or null when the ciphertext cannot be decrypted
   * (legacy seeded dummy bytes, a lost key version). Bad ciphertext
   * must never 500 the rider's own profile — the admin-KYC
   * masked-null precedent. Warns once per rider+column, naming
   * neither bytes nor numbers.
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

  private toProfile(row: RiderRow, documents: RiderDocumentRow[]): RiderProfile {
    return {
      id: row.id,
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
      status: row.status,
      riderCommissionRate: row.rider_commission_rate,
      perDeliveryBonus: row.per_delivery_bonus,
      ratingAvg: row.rating_avg,
      ratingCount: row.rating_count,
      totalDeliveries: row.total_deliveries,
      documents: documents.map((doc) => ({
        docType: doc.doc_type,
        status: doc.status,
        uploadId: doc.upload_id,
        createdAt: doc.created_at.toISOString(),
      })),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }
}
