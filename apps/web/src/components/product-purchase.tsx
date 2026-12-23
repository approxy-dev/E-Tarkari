'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { loginPath } from '../lib/auth';
import {
  cartAction,
  defaultVariant,
  formatQuantityLabel,
  initialQuantity,
  dealLineTotal,
  localizedName,
  mrpSavingPercent,
  stepperState,
  variantNameDuplicatesUnit,
  variantStockState,
  type CatalogProduct,
  type CatalogVariant,
} from '../lib/catalog';
import { formatCardMoney } from '../lib/discovery';
import { localePath } from '../lib/i18n';
import { useCart } from './cart-provider';
import { primaryButtonClass } from './discovery-states';
import { useI18n } from './i18n-provider';
import { QuantityStepper } from './quantity-stepper';
import { useSession } from './session-provider';
import { useToast } from './toast-provider';

/**
 * Variant selection + fractional stepper + add-to-cart (T8.04),
 * shared by the catalog card (compact select) and the product
 * page (full radio list). Selection is local state; adding is
 * wired to the real cart API (`POST /me/cart/items`, T4.04) —
 * success syncs the cart state and opens the drawer (T8.05).
 * Anonymous adds are login-gated with `next` back
 * to this page (the selection itself does not survive the login
 * round-trip; the cart does, once added). A closed store still
 * accepts cart adds, matching the API — checkout is where
 * `STORE_CLOSED` is judged, and the store header says so.
 */
export function ProductPurchase({
  product,
  storeId,
  layout,
}: {
  product: CatalogProduct;
  storeId: string;
  layout: 'compact' | 'full';
}) {
  const { locale, t } = useI18n();
  const { status } = useSession();
  const router = useRouter();
  const toast = useToast();
  const { applyCart, openDrawer } = useCart();
  const productName = localizedName(product.nameEn, product.nameNe, locale);
  const [variantId, setVariantId] = useState<string | null>(
    () => defaultVariant(product)?.id ?? null,
  );
  const [quantity, setQuantity] = useState<string>(() => {
    const initial = defaultVariant(product);
    return initial === null ? '1' : initialQuantity(initial);
  });
  const [adding, setAdding] = useState(false);

  const variant: CatalogVariant | null =
    product.variants.find((candidate) => candidate.id === variantId) ?? defaultVariant(product);

  if (variant === null) {
    return <p className="text-sm font-medium text-ink-muted">{t('web.catalog.unavailable')}</p>;
  }

  const stock = variantStockState(variant);
  const state = stepperState(variant, quantity);
  const saving = mrpSavingPercent(variant.price, variant.mrp);
  const total = dealLineTotal(variant, state.quantity);
  const gate = cartAction(status);
  const variantName = localizedName(variant.nameEn, variant.nameNe, locale);

  const chooseVariant = (next: CatalogVariant) => {
    setVariantId(next.id);
    setQuantity(initialQuantity(next));
  };

  const addToCart = async (buyNow = false) => {
    if (gate === 'wait' || adding || !state.orderable) return;
    if (gate === 'login') {
      router.push(loginPath(locale, `${window.location.pathname}${window.location.search}`));
      return;
    }
    setAdding(true);
    try {
      const cart = await getApiClient().operations.addCartItem({
        body: { storeId, variantId: variant.id, quantity: state.quantity },
      });
      await applyCart(cart);
      toast.push(t('web.catalog.addedToCart', { name: productName }), 'success');
      if (buyNow) {
        router.push(`${localePath(locale, '/checkout')}?store=${storeId}`);
      } else {
        openDrawer(storeId);
      }
    } catch (error) {
      toast.pushError(error);
    } finally {
      setAdding(false);
    }
  };

  const variantOptionLabel = (candidate: CatalogVariant): string => {
    const name = localizedName(candidate.nameEn, candidate.nameNe, locale);
    const price = formatCardMoney(candidate.price, locale);
    const suffix =
      variantStockState(candidate) === 'out' ? ` — ${t('web.catalog.outOfStock')}` : '';
    return `${name} · ${price}${suffix}`;
  };

  return (
    <div className={layout === 'full' ? 'space-y-4' : 'space-y-3'}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span
          className={
            layout === 'full'
              ? 'text-[28px] font-extrabold tracking-tight text-accent-700'
              : 'text-lg font-bold text-accent-700'
          }
        >
          {formatCardMoney(variant.price, locale)}
        </span>
        {variant.mrp !== null && saving !== null ? (
          <>
            <span className="text-sm text-ink-muted line-through">
              {t('web.catalog.mrpLabel', { price: formatCardMoney(variant.mrp, locale) })}
            </span>
            <span className="text-sm font-semibold text-accent-700">
              {t('web.catalog.savePercent', {
                percent: localizeDigits(String(saving), locale === 'ne'),
              })}
            </span>
          </>
        ) : null}
        <span className="text-sm text-ink-muted">
          {t('web.catalog.perUnit', { unit: t(`units.${variant.unit}`) })}
        </span>
      </div>

      {product.variants.length > 1 ? (
        layout === 'compact' ? (
          <div>
            <label htmlFor={`variant-${product.id}`} className="sr-only">
              {t('web.catalog.variantLabel', { name: productName })}
            </label>
            <select
              id={`variant-${product.id}`}
              value={variant.id}
              onChange={(event) => {
                const next = product.variants.find(
                  (candidate) => candidate.id === event.target.value,
                );
                if (next) chooseVariant(next);
              }}
              className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {product.variants.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {variantOptionLabel(candidate)}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <fieldset>
            <legend className="text-sm font-medium text-ink">
              {t('web.catalog.variantLabel', { name: productName })}
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {product.variants.map((candidate) => {
                const selected = candidate.id === variant.id;
                return (
                  <label
                    key={candidate.id}
                    className={`inline-flex min-h-11 cursor-pointer items-center rounded-xl border px-4 py-2 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
                      selected
                        ? 'border-brand-600 bg-brand-50 font-semibold text-brand-900 ring-1 ring-brand-600'
                        : 'border-line bg-surface text-ink hover:bg-brand-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`variant-${product.id}`}
                      value={candidate.id}
                      checked={selected}
                      onChange={() => chooseVariant(candidate)}
                      className="sr-only"
                    />
                    {layout === 'full' ? (
                      <span className="flex flex-col items-center leading-tight">
                        <span className="font-bold">
                          {localizedName(candidate.nameEn, candidate.nameNe, locale)}
                        </span>
                        <span className="text-[13px] text-ink-muted">
                          {formatCardMoney(candidate.price, locale)}
                          {variantStockState(candidate) === 'out'
                            ? ` — ${t('web.catalog.outOfStock')}`
                            : ''}
                        </span>
                      </span>
                    ) : (
                      variantOptionLabel(candidate)
                    )}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )
      ) : variantNameDuplicatesUnit(
          variantName,
          t('web.catalog.perUnit', { unit: t(`units.${variant.unit}`) }),
        ) ? null : (
        <p className="text-sm text-ink-muted">{variantName}</p>
      )}

      <p
        className={`text-sm font-medium ${
          stock === 'out'
            ? 'text-danger-700'
            : stock === 'low'
              ? 'text-amber-800'
              : 'text-brand-800'
        }`}
      >
        {stock === 'out'
          ? t('web.catalog.outOfStock')
          : stock === 'low'
            ? t('web.catalog.lowStock', {
                quantity: formatQuantityLabel(variant.availableUnits, variant.unit, locale, t),
              })
            : t('web.catalog.inStock')}
      </p>

      {state.orderable ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <QuantityStepper
              productName={productName}
              variant={variant}
              quantity={state.quantity}
              onChange={setQuantity}
            />
            {total !== null ? (
              <p className="text-sm text-ink-muted">
                {t('web.catalog.lineTotal', { amount: formatCardMoney(total, locale) })}
                {product.offers.length > 0 ? ` (${t('web.catalog.beforeOffers')})` : ''}
              </p>
            ) : null}
          </div>
          <p className="text-xs text-ink-muted">
            {t('web.catalog.minQty', {
              quantity: formatQuantityLabel(variant.minOrderQty, variant.unit, locale, t),
            })}
            {' · '}
            {t('web.catalog.stepQty', {
              quantity: formatQuantityLabel(variant.qtyStep, variant.unit, locale, t),
            })}
            {state.maxQuantity !== null && variant.maxOrderQty !== null
              ? ` · ${t('web.catalog.maxQty', {
                  quantity: formatQuantityLabel(variant.maxOrderQty, variant.unit, locale, t),
                })}`
              : ''}
          </p>
          <div className={layout === 'full' ? 'flex flex-wrap gap-2.5' : ''}>
            {layout === 'full' ? (
              <button
                type="button"
                onClick={() => void addToCart(true)}
                disabled={adding || gate === 'wait'}
                title={gate === 'login' ? t('web.catalog.loginToAdd') : undefined}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-brand-600 bg-surface px-6 text-[15px] font-bold text-brand-800 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:px-8"
              >
                {t('web.product.buyNow')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void addToCart()}
              disabled={adding || gate === 'wait'}
              title={gate === 'login' ? t('web.catalog.loginToAdd') : undefined}
              className={`${primaryButtonClass} ${layout === 'full' ? 'min-h-12 flex-1 px-8 text-[15px]' : 'w-full'}`}
            >
              {adding
                ? t('web.catalog.adding')
                : layout === 'full' && total !== null
                  ? `${t('web.catalog.addToCart')} · ${formatCardMoney(total, locale)}`
                  : t('web.catalog.addToCart')}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
