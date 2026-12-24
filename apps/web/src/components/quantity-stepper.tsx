'use client';

import {
  formatQuantityLabel,
  stepQuantity,
  stepperState,
  type CatalogVariant,
} from '../lib/catalog';
import { useI18n } from './i18n-provider';

/**
 * Fractional quantity stepper (T8.04): − / quantity / + over the
 * pure `stepQuantity` grid (min/step/max/available, BigInt
 * milli-units — see `lib/catalog`). Buttons disable at the bounds,
 * and the step function itself refuses to cross them, so keyboard
 * or double-tap races cannot mint an off-step quantity. The
 * quantity is an `output` with a polite live region; the unit is
 * part of the announced value. Arrow keys step too (T8.08):
 * Up/Right increase, Down/Left decrease, from either button.
 */
export function QuantityStepper({
  productName,
  variant,
  quantity,
  onChange,
}: {
  productName: string;
  variant: CatalogVariant;
  quantity: string;
  onChange: (quantity: string) => void;
}) {
  const { locale, t } = useI18n();
  const state = stepperState(variant, quantity);
  const buttonClass =
    'flex h-[52px] w-11 items-center justify-center text-lg font-medium text-ink hover:bg-brand-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div
      role="group"
      aria-label={t('web.catalog.quantityLabel', { name: productName })}
      className="flex items-center overflow-hidden rounded-lg border border-line bg-surface"
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
          event.preventDefault();
          if (state.canIncrease) onChange(stepQuantity(variant, state.quantity, 1));
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
          event.preventDefault();
          if (state.canDecrease) onChange(stepQuantity(variant, state.quantity, -1));
        }
      }}
    >
      <button
        type="button"
        aria-label={t('web.catalog.decreaseQty', { name: productName })}
        disabled={!state.canDecrease}
        onClick={() => onChange(stepQuantity(variant, state.quantity, -1))}
        className={buttonClass}
      >
        <span aria-hidden="true">−</span>
      </button>
      <output
        aria-live="polite"
        className="min-w-14 text-center font-semibold tabular-nums text-ink"
      >
        {formatQuantityLabel(state.quantity, variant.unit, locale, t)}
      </output>
      <button
        type="button"
        aria-label={t('web.catalog.increaseQty', { name: productName })}
        disabled={!state.canIncrease}
        onClick={() => onChange(stepQuantity(variant, state.quantity, 1))}
        className={buttonClass}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  );
}
