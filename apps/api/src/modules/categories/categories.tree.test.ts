import { describe, expect, it } from 'vitest';
import { buildCategoryTree, type CategoryTreeInput } from './categories.tree.js';

/**
 * Public tree building (T3.05): nesting, sibling order, and the
 * reachability rule — an active node under an inactive (absent)
 * ancestor is hidden with its subtree, and corrupt legacy shapes
 * (cycles, dangling parents) never surface as roots.
 */

function node(overrides: Partial<CategoryTreeInput> & { id: string }): CategoryTreeInput {
  return {
    parentId: null,
    nameEn: overrides.id,
    nameNe: 'नाम',
    slug: overrides.id,
    sortOrder: 0,
    imageUrl: null,
    ...overrides,
  };
}

describe('buildCategoryTree', () => {
  it('nests children and sorts siblings by sortOrder, then nameEn, then id', () => {
    const tree = buildCategoryTree([
      node({ id: 'b-root', nameEn: 'Beans', sortOrder: 2 }),
      node({ id: 'a-root', nameEn: 'Leafy', sortOrder: 1 }),
      node({ id: 'child-2', parentId: 'a-root', nameEn: 'Spinach', sortOrder: 1 }),
      node({ id: 'child-1', parentId: 'a-root', nameEn: 'Mustard Greens', sortOrder: 1 }),
      node({ id: 'child-0', parentId: 'a-root', nameEn: 'Coriander', sortOrder: 0 }),
      node({ id: 'grandchild', parentId: 'child-0', nameEn: 'Coriander Seeds' }),
    ]);
    expect(tree.map((n) => n.id)).toEqual(['a-root', 'b-root']);
    expect(tree[0]?.children.map((n) => n.id)).toEqual(['child-0', 'child-1', 'child-2']);
    expect(tree[0]?.children[0]?.children.map((n) => n.id)).toEqual(['grandchild']);
    expect(tree[1]?.children).toEqual([]);
  });

  it('breaks full ties by id so the order is deterministic', () => {
    const tree = buildCategoryTree([
      node({ id: 'zzz', nameEn: 'Same', sortOrder: 1 }),
      node({ id: 'aaa', nameEn: 'Same', sortOrder: 1 }),
    ]);
    expect(tree.map((n) => n.id)).toEqual(['aaa', 'zzz']);
  });

  it('hides the subtree of an absent (inactive) ancestor', () => {
    // The service passes active rows only: 'inactive-parent' is not
    // in the input, so its active child and grandchild must not
    // surface — neither nested nor promoted to roots.
    const tree = buildCategoryTree([
      node({ id: 'root' }),
      node({ id: 'child', parentId: 'inactive-parent' }),
      node({ id: 'grandchild', parentId: 'child' }),
    ]);
    expect(tree.map((n) => n.id)).toEqual(['root']);
  });

  it('omits a parent cycle instead of recursing or rooting it', () => {
    const tree = buildCategoryTree([
      node({ id: 'root' }),
      node({ id: 'a', parentId: 'b' }),
      node({ id: 'b', parentId: 'a' }),
      node({ id: 'self', parentId: 'self' }),
    ]);
    expect(tree.map((n) => n.id)).toEqual(['root']);
  });

  it('returns an empty tree for no rows', () => {
    expect(buildCategoryTree([])).toEqual([]);
  });
});
