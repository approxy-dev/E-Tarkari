'use client';

import { useI18n } from './i18n-provider';

/**
 * Cart → Checkout → Payment → Done step pills (w5). Presentational:
 * `current` is 1 on the cart page, 2 on checkout (payment method is
 * chosen there, so 3 lights only on confirmation-adjacent states the
 * caller passes). Steps are not links — going back is the browser /
 * explicit back links, never a pill that might discard form state.
 */
export function CheckoutSteps({ current }: { current: 1 | 2 | 3 | 4 }) {
  const { t } = useI18n();
  const steps = [
    t('web.checkout.stepsCart'),
    t('web.checkout.stepsCheckout'),
    t('web.checkout.stepsPayment'),
    t('web.checkout.stepsDone'),
  ];
  return (
    <ol
      aria-label={t('web.checkout.stepsLabel')}
      className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {steps.map((label, index) => {
        const step = index + 1;
        const state = step < current ? 'done' : step === current ? 'now' : 'todo';
        return (
          <li key={label} className="flex shrink-0 items-center gap-2">
            {index > 0 ? (
              <span aria-hidden="true" className="h-px w-6 bg-line sm:w-14" />
            ) : null}
            <span
              aria-current={state === 'now' ? 'step' : undefined}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-sm font-bold ${
                state === 'now'
                  ? 'bg-brand-600 text-white'
                  : state === 'done'
                    ? 'bg-brand-50 text-brand-800'
                    : 'border border-line bg-surface text-ink-muted'
              }`}
            >
              <span aria-hidden="true">{state === 'done' ? '✓' : step}</span>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
