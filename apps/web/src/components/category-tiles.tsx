import Image from 'next/image';
import Link from 'next/link';
import { apiBaseUrl } from '../lib/api';
import { localizedName, resolveImageUrl, type CategoryTreeNode } from '../lib/discovery';
import { localePath, translatorFor, type Locale } from '../lib/i18n';

/**
 * Category tiles (T8.03): the tree's roots, in API order, each linking to
 * the store list filtered by that category (`?category=` — the API rolls
 * subcategories up, so a root tile matches stores stocking any leaf under
 * it). Children are named under the tile so the tile hints at its range
 * without a second navigation level on the home page. Hook-free: rendered
 * by the server home page from the cached tree.
 */
export function CategoryTiles({
  categories,
  locale,
}: {
  categories: CategoryTreeNode[];
  locale: Locale;
}) {
  const t = translatorFor(locale);
  if (categories.length === 0) {
    return <p className="mt-3 text-ink-muted">{t('web.home.categoriesEmpty')}</p>;
  }
  return (
    <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {categories.map((category) => {
        const name = localizedName(category.nameEn, category.nameNe, locale);
        const imageUrl = resolveImageUrl(category.imageUrl, apiBaseUrl());
        const children = category.children
          .map((child) => localizedName(child.nameEn, child.nameNe, locale))
          .join(', ');
        return (
          <li key={category.id}>
            <Link
              href={`${localePath(locale, '/stores')}?category=${category.id}`}
              className="group block overflow-hidden rounded-xl border border-line bg-surface shadow-card transition hover:shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <span className="relative block aspect-[4/3] bg-brand-50">
                {imageUrl !== null ? (
                  <Image
                    src={imageUrl}
                    alt=""
                    fill
                    sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 288px"
                    className="object-cover transition group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center text-4xl font-bold text-brand-800"
                  >
                    {name.charAt(0)}
                  </span>
                )}
              </span>
              <span className="block p-3">
                <span className="block font-medium text-ink">{name}</span>
                {children !== '' ? (
                  <span className="mt-0.5 block truncate text-sm text-ink-muted">{children}</span>
                ) : null}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
