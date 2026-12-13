import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `stores` / `store_staff` statements T3.03 needs.
 *
 * Reads return the pin read back out of the geography column and the
 * caller's staff role (`staff_role`, null when the caller is not staff
 * of that store) so the service can render `myRole` without a second
 * query. Mutations take the caller's `TxClient`; the service locks the
 * store row (`lockById`) before deciding anything stateful — slug
 * changes, open/close, the open-orders delete guard — so two console
 * tabs cannot interleave a check and a write.
 *
 * `logo_url` / `banner_url` store the attached upload's fileKey
 * (T3.02: attaching means another table stores the key). The service
 * derives the public URL from the key through the storage port; a
 * legacy external URL in the column is passed through as the URL with
 * no fileKey.
 */

export interface StoreRow extends Row {
  id: string;
  owner_id: string;
  name_en: string;
  name_ne: string;
  slug: string;
  description_en: string | null;
  description_ne: string | null;
  phone: string;
  email: string | null;
  address_text: string;
  address_text_ne: string | null;
  district: string | null;
  municipality: string | null;
  ward_no: number | null;
  latitude: number;
  longitude: number;
  logo_url: string | null;
  banner_url: string | null;
  registration_number: string | null;
  status: 'pending' | 'approved' | 'suspended' | 'closed';
  approved_by: string | null;
  approved_at: Date | null;
  is_open: boolean;
  min_order_amount: string;
  free_delivery_above: string | null;
  max_delivery_distance_m: number;
  avg_prep_minutes: number;
  timezone: string;
  commission_rate: string;
  rating_avg: string;
  rating_count: number;
  staff_role: 'manager' | 'staff' | null;
  created_at: Date;
  updated_at: Date;
}

/** Writable store fields, already validated/normalized by the schema. */
export interface StoreFields {
  nameEn?: string;
  nameNe?: string;
  slug?: string;
  descriptionEn?: string | null;
  descriptionNe?: string | null;
  phone?: string;
  email?: string | null;
  addressText?: string;
  addressTextNe?: string | null;
  district?: string | null;
  municipality?: string | null;
  wardNo?: number | null;
  latitude?: number;
  longitude?: number;
  logoFileKey?: string | null;
  bannerFileKey?: string | null;
  registrationNumber?: string | null;
  minOrderAmount?: string;
  freeDeliveryAbove?: string | null;
  maxDeliveryDistanceM?: number;
  avgPrepMinutes?: number;
  commissionRate?: string;
}

export interface StoreStaffRow extends Row {
  user_id: string;
  full_name: string;
  phone: string;
  role: 'manager' | 'staff';
  user_status: 'pending_verification' | 'active' | 'suspended' | 'deleted';
  created_at: Date;
}

export interface StaffUserRow extends Row {
  id: string;
  role: string;
  status: string;
  full_name: string;
}

/**
 * Columns every store read returns. `ST_Y`/`ST_X` of the geometry cast
 * are latitude/longitude; the stored point is (longitude, latitude),
 * as `ST_MakePoint` takes it. `$caller` is the second bind parameter
 * of every statement using this list — the LEFT JOIN that yields
 * `staff_role`.
 */
const STORE_COLUMNS = `s.id, s.owner_id, s.name_en, s.name_ne, s.slug,
  s.description_en, s.description_ne, s.phone, s.email,
  s.address_text, s.address_text_ne, s.district, s.municipality, s.ward_no,
  ST_Y(s.location::geometry) AS latitude,
  ST_X(s.location::geometry) AS longitude,
  s.logo_url, s.banner_url, s.registration_number, s.status,
  s.approved_by, s.approved_at, s.is_open,
  s.min_order_amount, s.free_delivery_above, s.max_delivery_distance_m,
  s.avg_prep_minutes, s.timezone, s.commission_rate, s.rating_avg,
  s.rating_count, ss.role AS staff_role, s.created_at, s.updated_at`;

const STORE_FROM = `FROM stores s
  LEFT JOIN store_staff ss ON ss.store_id = s.id AND ss.user_id = $2`;

/**
 * Field-to-column allowlist for the partial update. Identifiers come
 * only from this constant map, never from caller input (roadmap §3
 * rule 2); values are always bind parameters. `latitude`/`longitude`
 * are handled separately because they write one geography column.
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof StoreFields, string]> = [
  ['nameEn', 'name_en'],
  ['nameNe', 'name_ne'],
  ['slug', 'slug'],
  ['descriptionEn', 'description_en'],
  ['descriptionNe', 'description_ne'],
  ['phone', 'phone'],
  ['email', 'email'],
  ['addressText', 'address_text'],
  ['addressTextNe', 'address_text_ne'],
  ['district', 'district'],
  ['municipality', 'municipality'],
  ['wardNo', 'ward_no'],
  ['logoFileKey', 'logo_url'],
  ['bannerFileKey', 'banner_url'],
  ['registrationNumber', 'registration_number'],
  ['minOrderAmount', 'min_order_amount'],
  ['freeDeliveryAbove', 'free_delivery_above'],
  ['maxDeliveryDistanceM', 'max_delivery_distance_m'],
  ['avgPrepMinutes', 'avg_prep_minutes'],
  ['commissionRate', 'commission_rate'],
];

/** Order statuses that still need the store: everything but the terminal three. */
const TERMINAL_ORDER_STATUSES = ['delivered', 'cancelled', 'rejected'] as const;

@Injectable()
export class StoresRepository {
  constructor(private readonly db: DbService) {}

  /** Stores the caller owns or staffs, newest first. Deleted stores never appear. */
  async listMine(userId: string): Promise<StoreRow[]> {
    return this.db.query<StoreRow>(
      `SELECT ${STORE_COLUMNS} ${STORE_FROM}
        WHERE s.deleted_at IS NULL AND (s.owner_id = $1 OR ss.user_id IS NOT NULL)
        ORDER BY s.created_at DESC, s.id DESC`,
      [userId, userId],
    );
  }

  /** One live store by id, or null. Access is the service's decision. */
  async findById(storeId: string, callerId: string): Promise<StoreRow | null> {
    return this.db.queryOne<StoreRow>(
      `SELECT ${STORE_COLUMNS} ${STORE_FROM}
        WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [storeId, callerId],
    );
  }

  /** One live store, locked for the transaction. */
  async lockById(client: TxClient, storeId: string, callerId: string): Promise<StoreRow | null> {
    const { rows } = await client.query<StoreRow>(
      `SELECT ${STORE_COLUMNS} ${STORE_FROM}
        WHERE s.id = $1 AND s.deleted_at IS NULL
        FOR UPDATE OF s`,
      [storeId, callerId],
    );
    return rows[0] ?? null;
  }

  /** Whether a live store already holds this slug (the partial unique index's view). */
  async slugTaken(client: TxClient, slug: string, exceptStoreId?: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM stores
        WHERE slug = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR id <> $2)
        LIMIT 1`,
      [slug, exceptStoreId ?? null],
    );
    return rows.length === 1;
  }

  /**
   * The platform default commission, read through `setting_num` (the
   * API-set function from 0004) inside the create transaction, so the
   * copied value is the one current at insert. Falls back to the
   * column default when the setting row is missing.
   */
  async defaultCommissionRate(client: TxClient): Promise<string> {
    const { rows } = await client.query<{ rate: string }>(
      `SELECT setting_num('default_store_commission_pct', 10)::text AS rate`,
    );
    return rows[0]?.rate ?? '10';
  }

  /**
   * Inserts a `pending`, closed store. Status/is_open/commission are
   * decided by the service, never taken from the request body. The pin
   * is `ST_SetSRID(ST_MakePoint($lng, $lat), 4326)::geography` —
   * longitude first.
   */
  async insert(
    client: TxClient,
    ownerId: string,
    fields: Required<
      Pick<StoreFields, 'nameEn' | 'nameNe' | 'phone' | 'addressText' | 'latitude' | 'longitude'>
    > &
      StoreFields,
    slug: string,
    commissionRate: string,
  ): Promise<StoreRow> {
    const { rows } = await client.query<StoreRow>(
      `INSERT INTO stores
              (owner_id, name_en, name_ne, slug, description_en, description_ne,
               phone, email, address_text, address_text_ne, district, municipality,
               ward_no, location, logo_url, banner_url, registration_number,
               status, is_open, min_order_amount, free_delivery_above,
               max_delivery_distance_m, avg_prep_minutes, commission_rate)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
               ST_SetSRID(ST_MakePoint($14, $15), 4326)::geography,
               $16, $17, $18, 'pending', false,
               COALESCE($19::numeric, 0), $20::numeric,
               COALESCE($21::int, 5000), COALESCE($22::int, 20), $23::numeric)
       RETURNING id`,
      [
        ownerId,
        fields.nameEn,
        fields.nameNe,
        slug,
        fields.descriptionEn ?? null,
        fields.descriptionNe ?? null,
        fields.phone,
        fields.email ?? null,
        fields.addressText,
        fields.addressTextNe ?? null,
        fields.district ?? null,
        fields.municipality ?? null,
        fields.wardNo ?? null,
        fields.longitude,
        fields.latitude,
        fields.logoFileKey ?? null,
        fields.bannerFileKey ?? null,
        fields.registrationNumber ?? null,
        fields.minOrderAmount ?? null,
        fields.freeDeliveryAbove ?? null,
        fields.maxDeliveryDistanceM ?? null,
        fields.avgPrepMinutes ?? null,
        commissionRate,
      ],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('INSERT into stores returned no row');
    // Re-read through the shared column list so the response carries the
    // pin and defaults exactly as stored.
    const created = await this.lockById(client, id, ownerId);
    if (created === null) throw new Error('Inserted store could not be re-read');
    return created;
  }

  /**
   * Applies a partial update to a live store. Only fields present in
   * `fields` are written (`undefined` = not sent; `null` = clear).
   * Returns the updated row, or null when the store vanished.
   */
  async update(
    client: TxClient,
    storeId: string,
    callerId: string,
    fields: StoreFields,
  ): Promise<StoreRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [storeId];
    for (const [field, column] of UPDATE_COLUMNS) {
      const value = fields[field];
      if (value === undefined) continue;
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    }
    if (fields.latitude !== undefined && fields.longitude !== undefined) {
      params.push(fields.longitude, fields.latitude);
      sets.push(
        `location = ST_SetSRID(ST_MakePoint($${params.length - 1}, $${params.length}), 4326)::geography`,
      );
    }
    if (sets.length === 0) return this.lockById(client, storeId, callerId);
    const { rows } = await client.query<{ id: string }>(
      `UPDATE stores SET ${sets.join(', ')}
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id`,
      params,
    );
    if (rows.length === 0) return null;
    return this.lockById(client, storeId, callerId);
  }

  /**
   * Opens or closes a live store. Opening a non-approved store trips
   * `chk_store_open_only_when_approved`, which the error mapper turns
   * into `STORE_NOT_APPROVED` — the DB is the backstop behind the
   * service's own status check.
   */
  async setOpen(
    client: TxClient,
    storeId: string,
    callerId: string,
    isOpen: boolean,
  ): Promise<StoreRow | null> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE stores SET is_open = $2
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id`,
      [storeId, isOpen],
    );
    if (rows.length === 0) return null;
    return this.lockById(client, storeId, callerId);
  }

  /** Soft-deletes a live store, closing it in the same statement. */
  async softDelete(client: TxClient, storeId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE stores SET deleted_at = now(), is_open = false
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id`,
      [storeId],
    );
    return rows.length === 1;
  }

  /** Non-terminal orders for the store — the soft-delete guard's count. */
  async countOpenOrders(client: TxClient, storeId: string): Promise<number> {
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM orders
        WHERE store_id = $1 AND status <> ALL($2::order_status[])`,
      [storeId, [...TERMINAL_ORDER_STATUSES]],
    );
    return Number(rows[0]?.count ?? 0);
  }

  // ---- staff ----------------------------------------------------------

  /** The live user holding this phone, whatever their role, or null. */
  async findUserByPhone(client: TxClient, phone: string): Promise<StaffUserRow | null> {
    const { rows } = await client.query<StaffUserRow>(
      `SELECT id, role, status, full_name FROM users
        WHERE phone = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [phone],
    );
    return rows[0] ?? null;
  }

  /**
   * Provisions a passwordless `store_staff` account, `active` so the
   * `reset_password` OTP flow can set the first password and console
   * login can proceed (ADR 0015). `phone_verified_at` stays null: the
   * owner asserting the number is not the staff member proving it —
   * the OTP reset is that proof.
   */
  async insertStaffUser(client: TxClient, phone: string, fullName: string): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO users (phone, full_name, role, status)
       VALUES ($1, $2, 'store_staff', 'active')
       RETURNING id`,
      [phone, fullName],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('INSERT into users returned no row');
    return id;
  }

  /** The caller's staff role at this store, or null when not staff. */
  async staffRoleOf(
    client: TxClient,
    storeId: string,
    userId: string,
  ): Promise<'manager' | 'staff' | null> {
    const { rows } = await client.query<{ role: 'manager' | 'staff' }>(
      `SELECT role FROM store_staff WHERE store_id = $1 AND user_id = $2`,
      [storeId, userId],
    );
    return rows[0]?.role ?? null;
  }

  /** Adds the staff row. The (store_id, user_id) unique is the race backstop. */
  async insertStaff(
    client: TxClient,
    storeId: string,
    userId: string,
    role: 'manager' | 'staff',
  ): Promise<void> {
    await client.query(`INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, $3)`, [
      storeId,
      userId,
      role,
    ]);
  }

  /** All staff of a store with their account facts, oldest first. */
  async listStaff(storeId: string): Promise<StoreStaffRow[]> {
    return this.db.query<StoreStaffRow>(
      `SELECT ss.user_id, u.full_name, u.phone, ss.role,
              u.status AS user_status, ss.created_at
         FROM store_staff ss
         JOIN users u ON u.id = ss.user_id
        WHERE ss.store_id = $1
        ORDER BY ss.created_at ASC, ss.user_id ASC`,
      [storeId],
    );
  }

  /** One staff row of a store (for create/update responses), or null. */
  async findStaff(
    client: TxClient,
    storeId: string,
    userId: string,
  ): Promise<StoreStaffRow | null> {
    const { rows } = await client.query<StoreStaffRow>(
      `SELECT ss.user_id, u.full_name, u.phone, ss.role,
              u.status AS user_status, ss.created_at
         FROM store_staff ss
         JOIN users u ON u.id = ss.user_id
        WHERE ss.store_id = $1 AND ss.user_id = $2`,
      [storeId, userId],
    );
    return rows[0] ?? null;
  }

  /** Changes a staff member's store-level role. False when no such row. */
  async updateStaffRole(
    client: TxClient,
    storeId: string,
    userId: string,
    role: 'manager' | 'staff',
  ): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `UPDATE store_staff SET role = $3
        WHERE store_id = $1 AND user_id = $2
        RETURNING user_id`,
      [storeId, userId, role],
    );
    return rows.length === 1;
  }

  /** Removes the staff row; the user account remains. False when no such row. */
  async deleteStaff(client: TxClient, storeId: string, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ user_id: string }>(
      `DELETE FROM store_staff WHERE store_id = $1 AND user_id = $2 RETURNING user_id`,
      [storeId, userId],
    );
    return rows.length === 1;
  }
}
