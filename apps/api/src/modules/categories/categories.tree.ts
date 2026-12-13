import type { CategoryTreeNode } from '../../openapi/schemas/categories.schema.js';

/**
 * Building the public category tree (T3.05) from flat rows.
 *
 * The service feeds this every *active* category; the builder decides
 * reachability. A node appears only when its whole ancestor chain is
 * in the set and ends at a root — so an active child of an inactive
 * parent (the parent is absent from the input) is hidden with its
 * subtree, which is exactly the public semantics: deactivating a
 * category hides everything under it without touching the children's
 * own `is_active`, and reactivating restores the subtree as it was.
 *
 * The same rule disposes of corrupt legacy data the API would never
 * write: a parent cycle has no root, so its members are unreachable
 * and absent (the admin flat list still shows them, and a reparent
 * to root repairs them); a node whose parent id names nothing in the
 * set is absent rather than promoted to a root it never was.
 *
 * Siblings sort by `sortOrder`, then `nameEn`, then `id` — the same
 * order the admin list pages in, so the console and the shopfront
 * agree. Name comparison is by code unit, not locale: deterministic
 * across runtimes and collations, which is what an ordering that
 * clients cache wants.
 */

/** The flat fields the builder needs; the service maps rows to this. */
export interface CategoryTreeInput {
  id: string;
  parentId: string | null;
  nameEn: string;
  nameNe: string;
  slug: string;
  sortOrder: number;
  imageUrl: string | null;
}

/** Sibling order: sortOrder, then nameEn, then id. */
export function compareCategories(
  a: Pick<CategoryTreeInput, 'sortOrder' | 'nameEn' | 'id'>,
  b: Pick<CategoryTreeInput, 'sortOrder' | 'nameEn' | 'id'>,
): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.nameEn !== b.nameEn) return a.nameEn < b.nameEn ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

/**
 * Nests flat active rows into the public tree. Input order does not
 * matter; output siblings are sorted at every level. Nodes not
 * reachable from a root through the input set are omitted (see the
 * header: inactive ancestor, cycle, dangling parent).
 */
export function buildCategoryTree(rows: readonly CategoryTreeInput[]): CategoryTreeNode[] {
  const nodes = new Map<string, CategoryTreeNode>();
  for (const row of rows) {
    nodes.set(row.id, { ...row, children: [] });
  }

  const roots: CategoryTreeNode[] = [];
  for (const node of nodes.values()) {
    if (node.parentId === null) {
      roots.push(node);
      continue;
    }
    const parent = nodes.get(node.parentId);
    // Absent parent (inactive, or corrupt): the node stays out of the
    // tree. It is still in `nodes`, so its own children attach to it
    // and are hidden with it rather than surfacing as roots.
    if (parent !== undefined && parent !== node) parent.children.push(node);
  }

  const sortLevel = (level: CategoryTreeNode[]): void => {
    level.sort(compareCategories);
    for (const node of level) sortLevel(node.children);
  };
  sortLevel(roots);
  return roots;
}
