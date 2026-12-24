'use client';

import { useRouter } from 'next/navigation';
import { loginPath } from '../lib/auth';
import { favoriteAction } from '../lib/catalog';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Favorite heart (T8.04): login-gated. Anonymous taps go to login
 * with `next` back to this exact page (query included); while the
 * session bootstraps the button is inert rather than guessing;
 * signed-in taps toggle through `useFavorites`. The accessible
 * name says which product and which direction; `aria-pressed`
 * carries the state.
 */
export function FavoriteButton({
  productId,
  productName,
  isFavorite,
  onToggle,
  sizeClass = 'h-[52px] w-[52px] rounded-lg text-xl',
}: {
  productId: string;
  productName: string;
  isFavorite: boolean;
  onToggle: (productId: string, productName: string) => Promise<void>;
  sizeClass?: string;
}) {
  const { locale, t } = useI18n();
  const { status } = useSession();
  const router = useRouter();
  const action = favoriteAction(status);

  const onClick = () => {
    if (action === 'wait') return;
    if (action === 'login') {
      router.push(loginPath(locale, `${window.location.pathname}${window.location.search}`));
      return;
    }
    void onToggle(productId, productName);
  };

  return (
    <button
      type="button"
      aria-pressed={isFavorite}
      aria-label={t(isFavorite ? 'web.catalog.favoriteRemove' : 'web.catalog.favoriteAdd', {
        name: productName,
      })}
      title={action === 'login' ? t('web.catalog.loginToFavorite') : undefined}
      disabled={action === 'wait'}
      onClick={onClick}
      className={`flex ${sizeClass} shrink-0 items-center justify-center border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-40 ${
        isFavorite
          ? 'border-danger-700 bg-red-50 text-danger-700'
          : 'border-neutral-500 bg-surface text-neutral-700 hover:bg-brand-50'
      }`}
    >
      <span aria-hidden="true">{isFavorite ? '♥' : '♡'}</span>
    </button>
  );
}
