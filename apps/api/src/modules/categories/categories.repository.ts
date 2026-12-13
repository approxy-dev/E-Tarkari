import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * The `categories` statements T3.05 needs.
 *
 * The table (migration 0001) is platform-level and admin-managed:
 * self-referencing `parent_id`, unique `slug`, bilingual names,
 * `sort_order`, `is_active`, `image_url`, and no `deleted_at` —
 * categories are deactivated, never deleted (gap G13). There is no
 * audit trigger on the table, so audit is entirely API-written.
 *
 * Tree-shape questions (depth of a parent chain, height of a
 * subtree, whether a proposed parent sits inside the moved subtree)
 * are recursive CTEs with a path-array cycle guard: the API never
 * writes a cycle, but a legacy or hand-edited row must not turn a
 * reparent check into an infinite recursion. Structural writes take
 * {@link CategoriesRepository.lockTree} first, so two concurrent
 * reparents cannot each pass the cycle check against the other's
 * uncommitted state and commit a cycle between them.
 */

export interface CategoryRow extends Row {
  id: string;
  parent_id: string | null;
  name_en: string;
  name_ne: string;
  slug: string;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
}

/** Writable category fields, already validated by the schema. */
export interface CategoryFields {
  nameEn?: string;
  nameNe?: string;
  slug?: string;
  parentId?: string | null;
  sortOrder?: number;
  isActive?: boolean;
  imageFileKey?: string | null;
}

const CATEGORY_COLUMNS = 'id, parent_id, name_en, name_ne, slug, image_url, sort_order, is_active';

/**
 * Field-to-column allowlist for the partial update. Identifiers come
 * only from this constant map, never from caller input (roadmap §3
 * rule 2); values are always bind parameters.
 */
const UPDATE_COLUMNS: ReadonlyArray<readonly [keyof CategoryFields, string]> = [
  ['nameEn', 'name_en'],
  ['nameNe', 'name_ne'],
  ['slug', 'slug'],
  ['parentId', 'parent_id'],
  ['sortOrder', 'sort_order'],
  ['isActive', 'is_active'],
  ['imageFileKey', 'image_url'],
];

@Injectable()
export class CategoriesRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Serializes structural writes (create-with-parent, reparent) for
   * the transaction. Category writes are rare admin operations; one
   * advisory lock is cheaper and more obviously correct than lock
   * ordering across the two rows a reparent touches plus every row
   * the cycle check reads. Released at commit/rollback.
   */
  async lockTree(client: TxClient): Promise<void> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('categories-tree'))`);
  }

  /**
   * One keyset page of the admin flat list, inactive included,
   * ordered `(sort_order, name_en, id)`. `parentId` undefined means
   * every category; `'root'` roots only; a uuid that parent's
   * children (an unknown parent simply has none).
   */
  async listAdmin(
    parentId: string | 'root' | undefined,
    cursor: { s: number; n: string; id: string } | null,
    fetchLimit: number,
  ): Promise<CategoryRow[]> {
    // Root-only and children-of are separate parameters: one text
    // parameter cast to uuid in an OR branch would still be cast
    // (and fail) for the literal 'root'.
    return this.db.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS}
         FROM categories
        WHERE (($1::boolean AND parent_id IS NULL)
               OR ($2::uuid IS NOT NULL AND parent_id = $2::uuid)
               OR (NOT $1::boolean AND $2::uuid IS NULL))
          AND ($3::int IS NULL OR (sort_order, name_en, id) > ($3::int, $4::text, $5::uuid))
        ORDER BY sort_order ASC, name_en ASC, id ASC
        LIMIT $6`,
      [
        parentId === 'root',
        parentId !== undefined && parentId !== 'root' ? parentId : null,
        cursor?.s ?? null,
        cursor?.n ?? null,
        cursor?.id ?? null,
        fetchLimit,
      ],
    );
  }

  /** Every active category, for the public tree builder. */
  async listActive(): Promise<CategoryRow[]> {
    return this.db.query<CategoryRow>(`SELECT ${CATEGORY_COLUMNS} FROM categories WHERE is_active`);
  }

  /** One category by id, or null. */
  async findById(id: string): Promise<CategoryRow | null> {
    return this.db.queryOne<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1`,
      [id],
    );
  }

  /** One category, locked for the transaction. */
  async lockById(client: TxClient, id: string): Promise<CategoryRow | null> {
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1 FOR UPDATE`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Whether a category already holds this slug (the unique index's view). */
  async slugTaken(client: TxClient, slug: string, exceptId?: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `SELECT 1 AS found FROM categories
        WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)
        LIMIT 1`,
      [slug, exceptId ?? null],
    );
    return rows.length === 1;
  }

  /**
   * Depth of a category: 1 for a root, +1 per ancestor. Null when
   * the id does not exist. The path guard stops the walk if legacy
   * rows already form a cycle, returning the depth reached rather
   * than recursing forever.
   */
  async depthOf(client: TxClient, id: string): Promise<number | null> {
    const { rows } = await client.query<{ depth: number }>(
      `WITH RECURSIVE chain AS (
         SELECT id, parent_id, 1 AS depth, ARRAY[id] AS path
           FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id, c.parent_id, chain.depth + 1, chain.path || c.id
           FROM categories c
           JOIN chain ON c.id = chain.parent_id
          WHERE NOT c.id = ANY(chain.path)
       )
       SELECT max(depth) AS depth FROM chain`,
      [id],
    );
    return rows[0]?.depth ?? null;
  }

  /**
   * Height of the subtree rooted at `id`: 1 for a leaf, +1 per
   * descendant level. A reparent must fit this whole height under
   * the new parent, not just the moved node. Same cycle guard as
   * {@link depthOf}.
   */
  async subtreeHeight(client: TxClient, id: string): Promise<number> {
    const { rows } = await client.query<{ height: number }>(
      `WITH RECURSIVE subtree AS (
         SELECT id, 1 AS depth, ARRAY[id] AS path
           FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id, subtree.depth + 1, subtree.path || c.id
           FROM categories c
           JOIN subtree ON c.parent_id = subtree.id
          WHERE NOT c.id = ANY(subtree.path)
       )
       SELECT COALESCE(max(depth), 0) AS height FROM subtree`,
      [id],
    );
    return rows[0]?.height ?? 0;
  }

  /**
   * Whether `candidateId` is `id` itself or one of its descendants —
   * parenting `id` under either would close a cycle (gap G13).
   */
  async isSelfOrDescendant(client: TxClient, id: string, candidateId: string): Promise<boolean> {
    const { rows } = await client.query<{ found: number }>(
      `WITH RECURSIVE subtree AS (
         SELECT id, ARRAY[id] AS path FROM categories WHERE id = $1
         UNION ALL
         SELECT c.id, subtree.path || c.id
           FROM categories c
           JOIN subtree ON c.parent_id = subtree.id
          WHERE NOT c.id = ANY(subtree.path)
       )
       SELECT 1 AS found FROM subtree WHERE id = $2 LIMIT 1`,
      [id, candidateId],
    );
    return rows.length === 1;
  }

  /**
   * The sort_order that appends after the current siblings
   * (`max + 1`, or 1 for the first child/root). Concurrent appends
   * may share a value; sibling order then falls to name/id, which is
   * harmless for a display order.
   */
  async nextSortOrder(client: TxClient, parentId: string | null): Promise<number> {
    const { rows } = await client.query<{ next: number }>(
      `SELECT COALESCE(max(sort_order), 0) + 1 AS next
         FROM categories
        WHERE parent_id IS NOT DISTINCT FROM $1::uuid`,
      [parentId],
    );
    return rows[0]?.next ?? 1;
  }

  async insert(
    client: TxClient,
    fields: Required<Pick<CategoryFields, 'nameEn' | 'nameNe' | 'slug' | 'sortOrder'>> &
      CategoryFields,
  ): Promise<CategoryRow> {
    const { rows } = await client.query<CategoryRow>(
      `INSERT INTO categories
         (parent_id, name_en, name_ne, slug, image_url, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${CATEGORY_COLUMNS}`,
      [
        fields.parentId ?? null,
        fields.nameEn,
        fields.nameNe,
        fields.slug,
        fields.imageFileKey ?? null,
        fields.sortOrder,
        fields.isActive ?? true,
      ],
    );
    const row = rows[0];
    if (!row) throw new Error('INSERT into categories returned no row');
    return row;
  }

  /**
   * Applies the present fields and returns the row. The caller holds
   * the row lock and has already decided the change is legal.
   */
  async update(client: TxClient, id: string, fields: CategoryFields): Promise<CategoryRow> {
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
      if (!current) throw new Error('UPDATE categories: row vanished under its lock');
      return current;
    }
    const { rows } = await client.query<CategoryRow>(
      `UPDATE categories SET ${assignments.join(', ')}
        WHERE id = $1
        RETURNING ${CATEGORY_COLUMNS}`,
      params,
    );
    const row = rows[0];
    if (!row) throw new Error('UPDATE categories returned no row');
    return row;
  }
}
