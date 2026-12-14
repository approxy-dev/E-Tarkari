'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiClient } from '../lib/api';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';
import { useToast } from './toast-provider';

/**
 * Favorite state for a catalog/product page (T8.04, API T4.03).
 *
 * There is no per-product "is favorite" read, so a signed-in
 * visitor's favorites are walked once (100/page, the 500 cap is
 * five pages) into an id set the hearts render from. Anonymous
 * visitors fetch nothing — the button is a login gate instead
 * (`favoriteAction`). Toggles are optimistic with rollback: the
 * PUT is idempotent server-side, the DELETE answers 204, and any
 * failure restores the heart and toasts the rendered API error.
 */
export interface Favorites {
  /** Null while unknown (anonymous, or the walk is in flight). */
  ids: ReadonlySet<string> | null;
  isFavorite: (productId: string) => boolean;
  toggle: (productId: string, productName: string) => Promise<void>;
}

const PAGE_LIMIT = 100;
const MAX_PAGES = 5;

export function useFavorites(): Favorites {
  const { status } = useSession();
  const { t } = useI18n();
  const toast = useToast();
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  const toggling = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (status !== 'authenticated') {
      setIds(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const found = new Set<string>();
        let cursor: string | null = null;
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const result = await getApiClient().operations.listFavorites({
            query: { limit: PAGE_LIMIT, ...(cursor === null ? {} : { cursor }) },
          });
          for (const item of result.items) found.add(item.productId);
          cursor = result.nextCursor;
          if (cursor === null) break;
        }
        if (!cancelled) setIds(found);
      } catch {
        // Hearts render unsaved and a tap still PUTs idempotently;
        // a failed walk must not block shopping or toast on load.
        if (!cancelled) setIds(new Set());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status]);

  const toggle = useCallback(
    async (productId: string, productName: string) => {
      if (toggling.current.has(productId)) return;
      toggling.current.add(productId);
      const wasFavorite = ids?.has(productId) ?? false;
      setIds((current) => {
        const next = new Set(current ?? []);
        if (wasFavorite) next.delete(productId);
        else next.add(productId);
        return next;
      });
      try {
        const api = getApiClient();
        if (wasFavorite) {
          await api.operations.removeFavorite({ path: { productId } });
          toast.push(t('web.catalog.favoriteRemoved', { name: productName }), 'success');
        } else {
          await api.operations.addFavorite({ path: { productId } });
          toast.push(t('web.catalog.favoriteAdded', { name: productName }), 'success');
        }
      } catch (error) {
        setIds((current) => {
          const next = new Set(current ?? []);
          if (wasFavorite) next.add(productId);
          else next.delete(productId);
          return next;
        });
        toast.pushError(error);
      } finally {
        toggling.current.delete(productId);
      }
    },
    [ids, t, toast],
  );

  return {
    ids,
    isFavorite: (productId) => ids?.has(productId) ?? false,
    toggle,
  };
}
