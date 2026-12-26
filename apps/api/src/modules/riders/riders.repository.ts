import { Injectable } from '@nestjs/common';
import type { KycStatus, RiderDocType, RiderStatus, VehicleType } from '@etarkari/shared/enums';
import type { Row, TxClient } from '../../db/db.service.js';

/**
 * The `riders` / `rider_documents` statements T6.01 needs.
 *
 * Every read is scoped `user_id = $caller`: the profile is the
 * caller's own or it does not exist, so there is no id to probe.
 * The encrypted identity columns are selected only so the service
 * can decrypt for the masked last-4 (and the HMAC hashes only to
 * tell a same-value PATCH from a change); neither crosses the
 * wire, and no statement here logs a parameter.
 *
 * Mutations run under the caller's user-row lock
 * ({@link RidersRepository.lockUser}), serialising one rider's
 * onboard/patch/attach so the already-onboarded and duplicate
 * judgements are made against a stable row. The hash/vehicle
 * uniques remain the backstop for writers outside that lock (a
 * different rider racing the same citizenship number), mapped to
 * the same 409s.
 */

/** One rider profile as the service judges and renders it. */
export interface RiderRow extends Row {
  id: string;
  user_id: string;
  address_text: string;
  latitude: number;
  longitude: number;
  citizenship_no_enc: Buffer;
  citizenship_no_hash: Buffer;
  license_no_enc: Buffer;
  license_no_hash: Buffer;
  /** `YYYY-MM-DD` (the DATE column rendered as text, never a JS Date). */
  license_expiry: string;
  vehicle_type: VehicleType;
  vehicle_number: string;
  kyc_status: KycStatus;
  kyc_rejection_reason: string | null;
  status: RiderStatus;
  /** Current pin (T6.03); null until the first location ping. */
  current_latitude: number | null;
  current_longitude: number | null;
  location_updated_at: Date | null;
  rider_commission_rate: string;
  per_delivery_bonus: string;
  rating_avg: string;
  rating_count: number;
  total_deliveries: number;
  created_at: Date;
  updated_at: Date;
  /** Stage-1 deletion marker on the account (0035); optional for test fakes. */
  temporary_deleted_at?: Date | null;
}

/** One attached document; the upload id joins back through the private key. */
export interface RiderDocumentRow extends Row {
  doc_type: RiderDocType;
  status: KycStatus;
  upload_id: string | null;
  created_at: Date;
}

const RIDER_COLUMNS = `r.id, r.user_id, r.address_text,
  ST_Y(r.home_location::geometry) AS latitude,
  ST_X(r.home_location::geometry) AS longitude,
  r.citizenship_no_enc, r.citizenship_no_hash,
  r.license_no_enc, r.license_no_hash,
  r.license_expiry::text AS license_expiry,
  r.vehicle_type, r.vehicle_number,
  r.kyc_status, r.kyc_rejection_reason, r.status,
  ST_Y(r.current_location::geometry) AS current_latitude,
  ST_X(r.current_location::geometry) AS current_longitude,
  r.location_updated_at,
  r.rider_commission_rate::text AS rider_commission_rate,
  r.per_delivery_bonus::text AS per_delivery_bonus,
  r.rating_avg::text AS rating_avg, r.rating_count, r.total_deliveries,
  r.created_at, r.updated_at,
  (SELECT u.temporary_deleted_at FROM users u WHERE u.id = r.user_id)
    AS temporary_deleted_at`;

/**
 * One recorded ping (T6.03): the current pin as stored, whether
 * the retained history appended, and when it may append again.
 */
export interface RecordedLocation extends Row {
  latitude: number;
  longitude: number;
  location_updated_at: Date;
  history_appended: boolean;
  next_history_at: Date;
}

/** The fields onboarding writes, already canonicalised/encrypted by the service. */
export interface RiderInsert {
  addressText: string;
  latitude: number;
  longitude: number;
  citizenshipEnc: Buffer;
  citizenshipHash: Buffer;
  licenseEnc: Buffer;
  licenseHash: Buffer;
  licenseExpiry: string;
  vehicleType: VehicleType;
  vehicleNumber: string;
  commissionRate: string;
}

/**
 * A partial profile update. `undefined` = not sent. `resetKyc`
 * returns an approved/rejected/expired profile to `pending`,
 * clears the review stamps and forces `offline` in the same
 * statement (the `chk_online_requires_kyc` order: offline first,
 * in one UPDATE the check sees the final row).
 */
export interface RiderPatch {
  addressText?: string;
  latitude?: number;
  longitude?: number;
  citizenshipEnc?: Buffer;
  citizenshipHash?: Buffer;
  licenseEnc?: Buffer;
  licenseHash?: Buffer;
  licenseExpiry?: string;
  vehicleType?: VehicleType;
  vehicleNumber?: string;
  resetKyc: boolean;
}

@Injectable()
export class RidersRepository {
  /** Serialises one user's rider-profile writes (the addresses pattern). */
  async lockUser(client: TxClient, userId: string): Promise<void> {
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
  }

  /** The caller's profile, or null. `forUpdate` inside a mutation transaction. */
  async findByUserId(
    client: TxClient,
    userId: string,
    forUpdate = false,
  ): Promise<RiderRow | null> {
    const { rows } = await client.query<RiderRow>(
      `SELECT ${RIDER_COLUMNS} FROM riders r WHERE r.user_id = $1${forUpdate ? ' FOR UPDATE OF r' : ''}`,
      [userId],
    );
    return rows[0] ?? null;
  }

  /**
   * Which identity values another rider already holds. One query,
   * three booleans, no owner identity — the answer must not become
   * an oracle for who registered a number. `exceptRiderId` is the
   * caller's own profile on PATCH (keeping your own number is not
   * a duplicate).
   */
  async duplicates(
    client: TxClient,
    input: {
      citizenshipHash: Buffer | null;
      licenseHash: Buffer | null;
      vehicleNumber: string | null;
      exceptRiderId: string | null;
    },
  ): Promise<{ citizenship: boolean; license: boolean; vehicle: boolean }> {
    const { rows } = await client.query<{
      citizenship: boolean;
      license: boolean;
      vehicle: boolean;
    }>(
      `SELECT
         EXISTS (SELECT 1 FROM riders
                  WHERE $1::bytea IS NOT NULL AND citizenship_no_hash = $1
                    AND ($4::uuid IS NULL OR id <> $4)) AS citizenship,
         EXISTS (SELECT 1 FROM riders
                  WHERE $2::bytea IS NOT NULL AND license_no_hash = $2
                    AND ($4::uuid IS NULL OR id <> $4)) AS license,
         EXISTS (SELECT 1 FROM riders
                  WHERE $3::text IS NOT NULL AND vehicle_number = $3
                    AND ($4::uuid IS NULL OR id <> $4)) AS vehicle`,
      [input.citizenshipHash, input.licenseHash, input.vehicleNumber, input.exceptRiderId],
    );
    return rows[0] ?? { citizenship: false, license: false, vehicle: false };
  }

  /**
   * The platform default rider commission, read through
   * `setting_num` inside the onboarding transaction (the stores
   * pattern), falling back to the column default (100) when the
   * setting row is missing.
   */
  async defaultCommissionRate(client: TxClient): Promise<string> {
    const { rows } = await client.query<{ rate: string }>(
      `SELECT setting_num('default_rider_commission_pct', 85)::text AS rate`,
    );
    return rows[0]?.rate ?? '85';
  }

  /**
   * Inserts the `pending`, `offline` profile. KYC status, status
   * and commission are decided by the service/settings, never the
   * body. The pin is longitude-first, as everywhere.
   */
  async insert(client: TxClient, userId: string, fields: RiderInsert): Promise<RiderRow> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO riders
              (user_id, address_text, home_location,
               citizenship_no_enc, citizenship_no_hash,
               license_no_enc, license_no_hash, license_expiry,
               vehicle_type, vehicle_number, rider_commission_rate, per_delivery_bonus)
       VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
               $5, $6, $7, $8, $9::date, $10, $11, $12::numeric,
               setting_num('default_rider_per_delivery_bonus', 15))
       RETURNING id`,
      [
        userId,
        fields.addressText,
        fields.longitude,
        fields.latitude,
        fields.citizenshipEnc,
        fields.citizenshipHash,
        fields.licenseEnc,
        fields.licenseHash,
        fields.licenseExpiry,
        fields.vehicleType,
        fields.vehicleNumber,
        fields.commissionRate,
      ],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('INSERT into riders returned no row');
    const created = await this.findByUserId(client, userId);
    if (created === null) throw new Error('Inserted rider could not be re-read');
    return created;
  }

  /** Applies a partial update to the caller's profile and re-reads it. */
  async update(
    client: TxClient,
    riderId: string,
    userId: string,
    patch: RiderPatch,
  ): Promise<RiderRow> {
    await client.query(
      `UPDATE riders SET
         address_text = COALESCE($2, address_text),
         home_location = CASE WHEN $3::float8 IS NOT NULL
                              THEN ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography
                              ELSE home_location END,
         citizenship_no_enc = COALESCE($5, citizenship_no_enc),
         citizenship_no_hash = COALESCE($6, citizenship_no_hash),
         license_no_enc = COALESCE($7, license_no_enc),
         license_no_hash = COALESCE($8, license_no_hash),
         license_expiry = COALESCE($9::date, license_expiry),
         vehicle_type = COALESCE($10, vehicle_type),
         vehicle_number = COALESCE($11, vehicle_number),
         kyc_status = CASE WHEN $12 THEN 'pending'::kyc_status ELSE kyc_status END,
         kyc_reviewed_by = CASE WHEN $12 THEN NULL ELSE kyc_reviewed_by END,
         kyc_reviewed_at = CASE WHEN $12 THEN NULL ELSE kyc_reviewed_at END,
         kyc_rejection_reason = CASE WHEN $12 THEN NULL ELSE kyc_rejection_reason END,
         status = CASE WHEN $12 THEN 'offline'::rider_status ELSE status END,
         updated_at = now()
       WHERE id = $1`,
      [
        riderId,
        patch.addressText ?? null,
        patch.latitude ?? null,
        patch.longitude ?? null,
        patch.citizenshipEnc ?? null,
        patch.citizenshipHash ?? null,
        patch.licenseEnc ?? null,
        patch.licenseHash ?? null,
        patch.licenseExpiry ?? null,
        patch.vehicleType ?? null,
        patch.vehicleNumber ?? null,
        patch.resetKyc,
      ],
    );
    const updated = await this.findByUserId(client, userId);
    if (updated === null) throw new Error('Updated rider could not be re-read');
    return updated;
  }

  /** Attached documents with their upload ids; the file key never leaves this layer. */
  async documents(
    client: TxClient,
    riderId: string,
    ownerUserId: string,
  ): Promise<RiderDocumentRow[]> {
    const { rows } = await client.query<RiderDocumentRow>(
      `SELECT d.doc_type, d.status, u.id AS upload_id, d.created_at
         FROM rider_documents d
         LEFT JOIN file_uploads u
           ON u.storage_key = d.file_key AND u.owner_user_id = $2
        WHERE d.rider_id = $1
        ORDER BY d.doc_type`,
      [riderId, ownerUserId],
    );
    return rows;
  }

  /** The current file key for one document type, or null. Internal only. */
  async documentFileKey(
    client: TxClient,
    riderId: string,
    docType: RiderDocType,
  ): Promise<string | null> {
    const { rows } = await client.query<{ file_key: string }>(
      'SELECT file_key FROM rider_documents WHERE rider_id = $1 AND doc_type = $2',
      [riderId, docType],
    );
    return rows[0]?.file_key ?? null;
  }

  /**
   * Attach-or-replace one document type. Replace resets the review
   * stamps and status to `pending` and refreshes `created_at`, so
   * the row always describes the current attachment. Returns
   * whether an existing document was replaced.
   */
  async upsertDocument(
    client: TxClient,
    riderId: string,
    docType: RiderDocType,
    fileKey: string,
  ): Promise<{ replaced: boolean }> {
    const { rows } = await client.query<{ replaced: boolean }>(
      `INSERT INTO rider_documents (rider_id, doc_type, file_key)
       VALUES ($1, $2, $3)
       ON CONFLICT (rider_id, doc_type) DO UPDATE
         SET file_key = EXCLUDED.file_key,
             status = 'pending',
             reviewed_by = NULL,
             reviewed_at = NULL,
             created_at = now()
       RETURNING (xmax <> 0) AS replaced`,
      [riderId, docType, fileKey],
    );
    return { replaced: rows[0]?.replaced ?? false };
  }

  /**
   * Whether a delivery is in this rider's hands (T6.03): an order
   * assigned to them in `rider_assigned`/`picked_up`, or an
   * accepted assignment on such an order. The order status is the
   * judge — an accepted assignment row outlives its delivery, so
   * `accepted` alone would refuse offline forever after the first
   * job. `busy` status is checked by the service beside this:
   * either signal refuses, so an inconsistent row cannot be
   * walked away from mid-delivery.
   */
  async hasActiveDelivery(client: TxClient, riderId: string): Promise<boolean> {
    const { rows } = await client.query<{ active: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM orders
          WHERE rider_id = $1 AND status IN ('rider_assigned', 'picked_up')
       ) OR EXISTS (
         SELECT 1 FROM rider_assignments a
           JOIN orders o ON o.id = a.order_id
          WHERE a.rider_id = $1 AND a.status = 'accepted'
            AND o.status IN ('rider_assigned', 'picked_up')
       ) AS active`,
      [riderId],
    );
    return rows[0]?.active ?? false;
  }

  /**
   * Cancels the rider's open (`offered`) assignments when they go
   * offline (T6.03): an offer was made because the rider was
   * online, and the accept trigger does not re-check availability
   * — leaving offers open would let an offline rider accept into
   * an assigned order the `busy` flip then cannot mark. Returns
   * how many were cancelled, for the audit row.
   */
  async cancelOpenOffers(client: TxClient, riderId: string): Promise<number> {
    const result = await client.query(
      `UPDATE rider_assignments
          SET status = 'cancelled', responded_at = now()
        WHERE rider_id = $1 AND status = 'offered'`,
      [riderId],
    );
    return result.rowCount ?? 0;
  }

  /** Flips availability and re-reads the profile. Caller judged the transition. */
  async setStatus(
    client: TxClient,
    riderId: string,
    userId: string,
    status: RiderStatus,
  ): Promise<RiderRow> {
    await client.query(`UPDATE riders SET status = $2, updated_at = now() WHERE id = $1`, [
      riderId,
      status,
    ]);
    const updated = await this.findByUserId(client, userId);
    if (updated === null) throw new Error('Updated rider could not be re-read');
    return updated;
  }

  /**
   * Records one location ping (T6.03) in a single statement:
   * `current_location`/`location_updated_at` always update, and a
   * `rider_location_history` row appends only when the last
   * retained row is at least `throttleSeconds` old — judged here,
   * in the database, never trusted to the client. The service
   * holds the rider row lock, so concurrent pings serialise and
   * the `NOT EXISTS` cannot race a second append inside the
   * window. The pin is longitude-first, as everywhere.
   *
   * The history table is month-partitioned with a DEFAULT
   * partition: a month the owner-role partition cron missed lands
   * in `rider_location_history_default` instead of failing the
   * ping (docs/ops-jobs.md), so this insert needs no partition
   * handling and `app_backend` needs no DDL — only the INSERT
   * grant it already holds. History is append-only (trigger);
   * nothing here updates or deletes it.
   */
  async recordLocation(
    client: TxClient,
    riderId: string,
    latitude: number,
    longitude: number,
    throttleSeconds: number,
  ): Promise<RecordedLocation> {
    const { rows } = await client.query<RecordedLocation>(
      `WITH upd AS (
         UPDATE riders
            SET current_location =
                  ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography,
                location_updated_at = now(),
                updated_at = now()
          WHERE id = $1
          RETURNING location_updated_at,
                    ST_Y(current_location::geometry) AS latitude,
                    ST_X(current_location::geometry) AS longitude
       ),
       hist AS (
         INSERT INTO rider_location_history (rider_id, location)
         SELECT $1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography
          WHERE NOT EXISTS (
            SELECT 1 FROM rider_location_history
             WHERE rider_id = $1
               AND recorded_at > now() - make_interval(secs => $4)
          )
         RETURNING recorded_at
       ),
       last AS (
         SELECT max(recorded_at) AS recorded_at
           FROM rider_location_history
          WHERE rider_id = $1
       )
       SELECT upd.latitude, upd.longitude, upd.location_updated_at,
              EXISTS (SELECT 1 FROM hist) AS history_appended,
              COALESCE((SELECT recorded_at FROM hist), last.recorded_at)
                + make_interval(secs => $4) AS next_history_at
         FROM upd CROSS JOIN last`,
      [riderId, latitude, longitude, throttleSeconds],
    );
    const recorded = rows[0];
    if (!recorded) throw new Error('Location update returned no row');
    return recorded;
  }
}
