'use client';

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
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
import { CartIcon } from './icons';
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
 * Anonymous adds go to the device-local guest cart (login is
 * asked only at checkout, and the guest cart merges into the
 * account cart then). A closed store still
 * accepts cart adds, matching the API — checkout is where
 * `STORE_CLOSED` is judged, and the store header says so.
 */
export function ProductPurchase({
  product,
  storeId,
  layout,
  trailing,
}: {
  product: CatalogProduct;
  storeId: string;
  layout: 'compact' | 'full';
  /** Sheet heart square beside the wide CTA (full layout only). */
  trailing?: ReactNode;
}) {
  const { locale, t } = useI18n();
  const { status } = useSession();
  const router = useRouter();
  const toast = useToast();
  const { applyCart, openDrawer, addGuest } = useCart();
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
    setAdding(true);
    try {
      if (status === 'anonymous') {
        const added = await addGuest({
          storeId,
          productId: product.id,
          variantId: variant.id,
          quantity: state.quantity,
          snapshot: {
            productNameEn: product.nameEn,
            productNameNe: product.nameNe,
            variantNameEn: variant.nameEn,
            variantNameNe: variant.nameNe,
            storeNameEn: '',
            storeNameNe: '',
            storeSlug: null,
            storeOpenNow: null,
            unit: variant.unit,
            unitPrice: variant.price,
            priceAtAdd: variant.price,
            regularPrice: variant.regularPrice,
            mrp: variant.mrp,
            imageUrl: product.imageUrl,
            minOrderQty: variant.minOrderQty,
            qtyStep: variant.qtyStep,
            maxOrderQty: variant.maxOrderQty,
            availableUnits: variant.availableUnits,
            allowFractional: variant.allowFractional,
          },
        });
        if (!added) {
          toast.push(t('web.catalog.outOfStock'), 'error');
          return;
        }
      } else {
        const cart = await getApiClient().operations.addCartItem({
          body: { storeId, variantId: variant.id, quantity: state.quantity },
        });
        await applyCart(cart);
      }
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
              ? 'text-[32px] font-bold tracking-tight tabular-nums text-accent-700'
              : 'text-lg font-bold tabular-nums text-accent-700'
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
        <span className="text-[15px] text-ink-muted">{`/ ${t(`units.${variant.unit}`)}`}</span>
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
                    className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 py-2 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 ${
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

      {layout === 'full' && stock === 'in' ? null : (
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
      )}

      {state.orderable ? (
        <>
          {layout === 'full' ? (
            <div className="sticky bottom-[76px] z-30 flex items-stretch gap-3 rounded-xl bg-surface/95 p-2 shadow-card backdrop-blur md:static md:p-0 md:shadow-none">
              <QuantityStepper
                productName={productName}
                variant={variant}
                quantity={state.quantity}
                onChange={setQuantity}
              />
              <button
                type="button"
                onClick={() => void addToCart()}
                disabled={adding || gate === 'wait'}
                className="inline-flex h-[52px] min-w-0 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] bg-brand-600 px-3 text-sm font-semibold sm:px-6 sm:text-base text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CartIcon className="h-5 w-5 shrink-0" />
                {adding
                  ? t('web.catalog.adding')
                  : total !== null
                    ? `${t('web.catalog.addToCart')} — ${formatCardMoney(total, locale)}`
                    : t('web.catalog.addToCart')}
              </button>
              {trailing}
            </div>
          ) : (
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
              <button
                type="button"
                onClick={() => void addToCart()}
                disabled={adding || gate === 'wait'}
                className={`${primaryButtonClass} w-full`}
              >
                {adding ? t('web.catalog.adding') : t('web.catalog.addToCart')}
              </button>
            </>
          )}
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
        </>
      ) : null}
    </div>
  );
}
