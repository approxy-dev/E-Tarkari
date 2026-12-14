import type { MetadataRoute } from 'next';
import type { CategoryTreeNode } from '../lib/discovery';
import { buildSitemapEntries } from '../lib/seo';
import { fetchAllStoreSlugs, fetchCategories } from '../lib/server-discovery';

/**
 * Dynamic sitemap (T8.08): static routes in both locales plus every
 * store page and category landing from the API, regenerated at most
 * hourly (`revalidate`) on top of the 60s data cache the reads already
 * carry. API down → static routes only: a sitemap that 500s during an
 * outage teaches crawlers to stop asking, and the static half is still
 * true. Middleware never touches this path (its matcher excludes
 * dotted files), so no locale prefix is minted for it.
 */
export const revalidate = 3600;

function flattenCategoryIds(nodes: readonly CategoryTreeNode[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    ids.push(node.id, ...flattenCategoryIds(node.children));
  }
  return ids;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [stores, categories] = await Promise.all([fetchAllStoreSlugs('en'), fetchCategories('en')]);
  return buildSitemapEntries({
    storeSlugs: stores.ok ? stores.data : [],
    categoryIds: categories.ok ? flattenCategoryIds(categories.data) : [],
  });
}
