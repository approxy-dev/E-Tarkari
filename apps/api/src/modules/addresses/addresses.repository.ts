import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `addresses` statements the address book needs (T2.15).
 *
 * Every statement is scoped `user_id = $caller AND deleted_at IS NULL`:
 * ownership is a `WHERE` clause, not a load-then-compare, so another
 * customer's address and a nonexistent one are the same empty result and
 * the service answers both with the one `ownershipFailure()` 404.
 *
 * Mutations take the caller's `TxClient` and first lock the user row
 * (`lockCustomer`). That lock is the concurrency control for the whole
 * module: it serialises create/patch/delete for one customer, so the
 * 10-address count, the first-address default and the default switch are
 * all decided against a stable set. The partial unique index
 * `uq_default_address` remains the backstop — a writer outside this module
 * racing a default switch gets `ADDRESS_DEFAULT_CONFLICT`, which `withTx`
 * retries — but through this module two defaults cannot be attempted.
 */

/** A saved address with its pin read back out of the geography column. */
export interface AddressRow extends Row {
  id: string;
  label: string | null;
  recipient_name: string | null;
  recipient_phone: string | null;
  address_text: string;
  landmark: string | null;
  district: string | null;
  municipality: string | null;
  ward_no: number | null;
  tole: string | null;
  latitude: number;
  longitude: number;
  is_default: boolean;
  created_at: Date;
  updated_at: Date;
}

/**
 * Columns every read returns. `ST_Y`/`ST_X` of the geometry cast are the
 * latitude/longitude — Y first in the select list only because the wire
 * shape lists latitude first; the stored point is (longitude, latitude),
 * as `ST_MakePoint` takes it.
 */
const ADDRESS_COLUMNS = `id, label, recipient_name, recipient_phone, address_text,
  landmark, district, municipality, ward_no, tole,
  ST_Y(location::geometry) AS latitude,
  ST_X(location::geometry) AS longitude,
  is_default, created_at, updated_at`;

/** The writable fields, already validated and normalized by the schema. */
export interface AddressFields {
  label?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  addressText?: string;
  landmark?: string | null;
  district?: string | null;
  municipality?: string | null;
  wardNo?: number | null;
  tole?: string | null;
  latitude?: number;
  longitude?: number;
}

@Injectable()
export class AddressesRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row for the transaction, if it is still a live
   * customer. Returns false when the account was deleted (or is not a
   * customer) after the token was issued — the caller answers 401.
   *
   * Locking `users` rather than taking an advisory lock also serialises
   * against account deletion and admin suspend, which take the same lock:
   * an address cannot be created into an account that is being deleted.
   */
  async lockCustomer(client: TxClient, userId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE id = $1 AND deleted_at IS NULL AND role = 'customer'
        FOR UPDATE`,
      [userId],
    );
    return rows.length === 1;
  }

  /** All live addresses, default first, then most recently created. */
  async listForUser(userId: string): Promise<AddressRow[]> {
    return this.db.query<AddressRow>(
      `SELECT ${ADDRESS_COLUMNS}
         FROM addresses
        WHERE user_id = $1 AND deleted_at IS NULL
        ORDER BY is_default DESC, created_at DESC, id DESC`,
      [userId],
    );
  }

  /** One live address of the caller's, or null (missing or not theirs). */
  async findForUser(userId: string, addressId: string): Promise<AddressRow | null> {
    return this.db.queryOne<AddressRow>(
      `SELECT ${ADDRESS_COLUMNS}
         FROM addresses
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [addressId, userId],
    );
  }

  /** One live address of the caller's, locked for the transaction. */
  async lockForUser(
    client: TxClient,
    userId: string,
    addressId: string,
  ): Promise<AddressRow | null> {
    const { rows } = await client.query<AddressRow>(
      `SELECT ${ADDRESS_COLUMNS}
         FROM addresses
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [addressId, userId],
    );
    return rows[0] ?? null;
  }

  /** How many live addresses the caller has. Read under the user-row lock. */
  async countForUser(client: TxClient, userId: string): Promise<number> {
    const { rows } = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM addresses
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /** The most recently created live address other than `exceptId`, if any. */
  async mostRecentOtherId(
    client: TxClient,
    userId: string,
    exceptId: string,
  ): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id
         FROM addresses
        WHERE user_id = $1 AND deleted_at IS NULL AND id <> $2
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [userId, exceptId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Unsets the current default (all of them, though the index allows one).
   * Always the first half of a default switch, in the same transaction as
   * the set, so the partial unique index never sees two defaults.
   */
  async unsetDefaults(client: TxClient, userId: string): Promise<void> {
    await client.query(
      `UPDATE addresses SET is_default = false
        WHERE user_id = $1 AND is_default AND deleted_at IS NULL`,
      [userId],
    );
  }

  /** Sets one live address of the caller's as the default. */
  async setDefault(client: TxClient, userId: string, addressId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE addresses SET is_default = true
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [addressId, userId],
    );
    return rows.length === 1;
  }

  /**
   * Inserts an address. The pin is stored as
   * `ST_SetSRID(ST_MakePoint($lng, $lat), 4326)::geography` — longitude
   * first, because that is the (x, y) order `ST_MakePoint` takes; swapping
   * them would put every Kathmandu pin in the ocean off Somalia and the
   * bounding-box validation would not catch it, since both numbers are
   * individually in range.
   */
  async insert(
    client: TxClient,
    userId: string,
    fields: Required<Pick<AddressFields, 'addressText' | 'latitude' | 'longitude'>> & AddressFields,
    isDefault: boolean,
  ): Promise<AddressRow> {
    const { rows } = await client.query<AddressRow>(
      `INSERT INTO addresses
              (user_id, label, recipient_name, recipient_phone, address_text,
               landmark, district, municipality, ward_no, tole, location, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
               ST_SetSRID(ST_MakePoint($11, $12), 4326)::geography, $13)
       RETURNING ${ADDRESS_COLUMNS}`,
      [
        userId,
        fields.label ?? null,
        fields.recipientName ?? null,
        fields.recipientPhone ?? null,
        fields.addressText,
        fields.landmark ?? null,
        fields.district ?? null,
        fields.municipality ?? null,
        fields.wardNo ?? null,
        fields.tole ?? null,
        fields.longitude,
        fields.latitude,
        isDefault,
      ],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into addresses returned no row');
    return row;
  }

  /**
   * Applies a partial update. Each field is tri-state, resolved by the
   * service: `undefined` leaves the column alone (the `$n::boolean` flag
   * says whether the field was sent at all, since `null` is a real value
   * meaning "clear it"); the pin moves only when both coordinates were
   * sent, which the schema already enforces.
   *
   * `is_default` is not touched here — the service runs the unset/set
   * switch explicitly so the ordering against the partial unique index is
   * visible in one place.
   */
  async update(
    client: TxClient,
    userId: string,
    addressId: string,
    fields: AddressFields,
  ): Promise<AddressRow | null> {
    const { rows } = await client.query<AddressRow>(
      `UPDATE addresses
          SET label           = CASE WHEN $3  THEN $4  ELSE label END,
              recipient_name  = CASE WHEN $5  THEN $6  ELSE recipient_name END,
              recipient_phone = CASE WHEN $7  THEN $8  ELSE recipient_phone END,
              address_text    = CASE WHEN $9  THEN $10 ELSE address_text END,
              landmark        = CASE WHEN $11 THEN $12 ELSE landmark END,
              district        = CASE WHEN $13 THEN $14 ELSE district END,
              municipality    = CASE WHEN $15 THEN $16 ELSE municipality END,
              ward_no         = CASE WHEN $17 THEN $18 ELSE ward_no END,
              tole            = CASE WHEN $19 THEN $20 ELSE tole END,
              location        = CASE WHEN $21
                                     THEN ST_SetSRID(ST_MakePoint($22, $23), 4326)::geography
                                     ELSE location END
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING ${ADDRESS_COLUMNS}`,
      [
        addressId,
        userId,
        fields.label !== undefined,
        fields.label ?? null,
        fields.recipientName !== undefined,
        fields.recipientName ?? null,
        fields.recipientPhone !== undefined,
        fields.recipientPhone ?? null,
        fields.addressText !== undefined,
        fields.addressText ?? null,
        fields.landmark !== undefined,
        fields.landmark ?? null,
        fields.district !== undefined,
        fields.district ?? null,
        fields.municipality !== undefined,
        fields.municipality ?? null,
        fields.wardNo !== undefined,
        fields.wardNo ?? null,
        fields.tole !== undefined,
        fields.tole ?? null,
        fields.latitude !== undefined && fields.longitude !== undefined,
        fields.longitude ?? null,
        fields.latitude ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  /**
   * Soft-deletes one live address of the caller's, clearing its default
   * flag in the same statement so the partial unique index frees the slot
   * before the service promotes a successor.
   */
  async softDelete(client: TxClient, userId: string, addressId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE addresses
          SET deleted_at = now(), is_default = false
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING id`,
      [addressId, userId],
    );
    return rows.length === 1;
  }
}
