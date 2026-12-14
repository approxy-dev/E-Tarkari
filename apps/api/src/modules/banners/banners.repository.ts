import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { BannerEntityLinkType, BannerLinkType, BannerState } from './banners.rules.js';

/**
 * The `banners` statements T7.03 needs.
 *
 * The table (migration 0001) is the home-screen carousel:
 * bilingual titles, `image_url` (the attached upload's storage
 * key, the category/product pattern), the `link_type` CHECK with
 * a free-text `link_target`, `sort_order`, an open-ended window
 * (`chk_banner_dates`), `is_active`, `created_by` — and no
 * `updated_at`, no `deleted_at`, no inbound foreign keys, and no
 * audit trigger. So audit is entirely API-written, and DELETE is
 * a real row delete (phase7-notes §3): nothing references a
 * banner, and the `banner.delete` audit row is the record.
 */

export interface BannerRow extends Row {
  id: string;
  title_en: string;
  title_ne: string;
  image_url: string;
  link_type: BannerLinkType;
  link_target: string | null;
  sort_order: number;
  starts_at: Date | null;
  ends_at: Date | null;
  is_active: boolean;
  created_by: string | null;
  created_at: Date;
  /** `created_at` at microsecond precision, for the keyset cursor. */
  created_at_cursor: string;
}

/** Writable banner fields, already validated by schema + service. */
export interface BannerFields {
  titleEn?: string;
  titleNe?: string;
  imageFileKey?: string;
  linkType?: BannerLinkType;
  linkTarget?: string | null;
  sortOrder?: number;
  startsAt?: Date | null;
  endsAt?: Date | null;
  isActive?: boolean;
}

const BANNER_COLUMNS = `id, title_en, title_ne, image_url, link_type, link_target,
  sort_order, starts_at, ends_at, is_active, created_by, created_at,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    AS created_at_cursor`;

/**
 * Field-to-column allowlist for the partial update. Identifiers
 * come only from this constant map, never from caller input
 * (roadmap §3 rule 2); values are always bind parameters.
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof BannerFields, string]> = [
  ['titleEn', 'title_en'],
  ['titleNe', 'title_ne'],
  ['imageFileKey', 'image_url'],
  ['linkType', 'link_type'],
  ['linkTarget', 'link_target'],
  ['sortOrder', 'sort_order'],
  ['startsAt', 'starts_at'],
  ['endsAt', 'ends_at'],
  ['isActive', 'is_active'],
];

/**
 * The derived-state predicate, mirroring `bannerState` in
 * banners.rules.ts exactly (inactive first, then expired,
 * scheduled, live) so the admin filter and the response's `state`
 * can never disagree. `$n` is the state parameter; the fragment is
 * a constant, the value a bind parameter.
 */
function statePredicate(param: string): string {
  return `(${param}::text IS NULL
    OR (${param} = 'inactive' AND NOT is_active)
    OR (${param} = 'expired' AND is_active
        AND ends_at IS NOT NULL AND ends_at <= now())
    OR (${param} = 'scheduled' AND is_active
        AND (ends_at IS NULL OR ends_at > now())
        AND starts_at IS NOT NULL AND starts_at > now())
    OR (${param} = 'live' AND is_active
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at > now())))`;
}

/**
 * Existence probes for entity link targets, one constant statement
 * per type. A soft-deleted product/store is not a target (its
 * public page is a 404); an inactive category, an unapproved
 * store or an unapproved/inactive offer still is — the admin may
 * prepare a banner ahead of the target going live, and the
 * target's own surface decides what a tap sees (phase7-notes §3).
 */
const TARGET_EXISTS_SQL: Record<BannerEntityLinkType, string> = {
  product: 'SELECT 1 AS found FROM products WHERE id = $1 AND deleted_at IS NULL',
  category: 'SELECT 1 AS found FROM categories WHERE id = $1',
  store: 'SELECT 1 AS found FROM stores WHERE id = $1 AND deleted_at IS NULL',
  offer: 'SELECT 1 AS found FROM offers WHERE id = $1',
};

@Injectable()
export class BannersRepository {
  constructor(private readonly db: DbService) {}

  /**
   * One keyset page of the admin list, inactive/expired included,
   * ordered `(sort_order, created_at, id)` — the carousel order,
   * so the console list reads as the home screen will.
   */
  async listAdmin(
    filters: { state?: BannerState; linkType?: BannerLinkType },
    cursor: { s: number; c: string; id: string } | null,
    fetchLimit: number,
  ): Promise<BannerRow[]> {
    return this.db.query<BannerRow>(
      `SELECT ${BANNER_COLUMNS}
         FROM banners
        WHERE ${statePredicate('$1')}
          AND ($2::text IS NULL OR link_type = $2)
          AND ($3::int IS NULL
               OR (sort_order, created_at, id) > ($3::int, $4::timestamptz, $5::uuid))
        ORDER BY sort_order ASC, created_at ASC, id ASC
        LIMIT $6`,
      [
        filters.state ?? null,
        filters.linkType ?? null,
        cursor?.s ?? null,
        cursor?.c ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** The public carousel: active, in window now, carousel order. */
  async listPublic(): Promise<BannerRow[]> {
    return this.db.query<BannerRow>(
      `SELECT ${BANNER_COLUMNS}
         FROM banners
        WHERE is_active
          AND (starts_at IS NULL OR starts_at <= now())
          AND (ends_at IS NULL OR ends_at > now())
        ORDER BY sort_order ASC, created_at ASC, id ASC`,
    );
  }

  /** One banner by id, or null. */
  async findById(id: string): Promise<BannerRow | null> {
    return this.db.queryOne<BannerRow>(`SELECT ${BANNER_COLUMNS} FROM banners WHERE id = $1`, [id]);
  }

  /** One banner, locked for the transaction. */
  async lockById(client: TxClient, id: string): Promise<BannerRow | null> {
    const { rows } = await client.query<BannerRow>(
      `SELECT ${BANNER_COLUMNS} FROM banners WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Whether an entity link target exists (see TARGET_EXISTS_SQL). */
  async targetExists(
    client: TxClient,
    linkType: BannerEntityLinkType,
    linkTarget: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(TARGET_EXISTS_SQL[linkType], [
      linkTarget,
    ]);
    return rows.length === 1;
  }

  /**
   * The sort_order that appends after the current banners
   * (`max + 1`, or 1 for the first). Concurrent appends may share
   * a value; carousel order then falls to creation time/id, which
   * is harmless for a display order (the category pattern).
   */
  async nextSortOrder(client: TxClient): Promise<number> {
    const { rows } = await client.query<{ next: number }>(
      `SELECT COALESCE(max(sort_order), 0) + 1 AS next FROM banners`,
    );
    return rows[0]?.next ?? 1;
  }

  async insert(
    client: TxClient,
    fields: Required<
      Pick<BannerFields, 'titleEn' | 'titleNe' | 'imageFileKey' | 'linkType' | 'sortOrder'>
    > &
      BannerFields & { createdBy: string },
  ): Promise<BannerRow> {
    const { rows } = await client.query<BannerRow>(
      `INSERT INTO banners
         (title_en, title_ne, image_url, link_type, link_target,
          sort_order, starts_at, ends_at, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${BANNER_COLUMNS}`,
      [
        fields.titleEn,
        fields.titleNe,
        fields.imageFileKey,
        fields.linkType,
        fields.linkTarget ?? null,
        fields.sortOrder,
        fields.startsAt ?? null,
        fields.endsAt ?? null,
        fields.isActive ?? true,
        fields.createdBy,
      ],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into banners returned no row');
    return row;
  }

  /**
   * Applies the present fields and returns the row. The caller
   * holds the row lock and has already judged the merged banner
   * legal (link pair, window, target existence, image attach).
   */
  async update(client: TxClient, id: string, fields: BannerFields): Promise<BannerRow> {
    const assignments: string[] = [];
    const params: unknown[] = [id];
    for (const [field, column] of UPDATE_COLUMNS) {
      const value = fields[field];
      if (value === undefined) continue;
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    }
    if (assignments.length === 0) {
      const current = await this.lockById(client, id);
      if (!current) throw new Error('UPDATE banners: row vanished under its lock');
      return current;
    }
    const { rows } = await client.query<BannerRow>(
      `UPDATE banners SET ${assignments.join(', ')}
        WHERE id = $1
        RETURNING ${BANNER_COLUMNS}`,
      params,
    );
    const row = rows[0];
    if (!row) throw new Error('UPDATE banners returned no row');
    return row;
  }

  /** Removes the row. The caller holds the lock and audits first. */
  async delete(client: TxClient, id: string): Promise<void> {
    await client.query('DELETE FROM banners WHERE id = $1', [id]);
  }
}
