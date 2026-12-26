'use client';

import { useEffect, useState } from 'react';
import { getApiClient } from '../lib/api';
import type { AppConfig } from '../lib/checkout';
import { translatorFor, type Locale } from '../lib/i18n';
import { onlineMethodEnabled, ONLINE_METHODS } from '../lib/online-payment';
import { useI18n } from './i18n-provider';

/**
 * Payment availability line/chips driven by public config: an
 * enabled eSewa/Khalti is named plainly, a disabled one is marked
 * coming soon, and while config is unknown only COD is claimed —
 * never a stale "coming soon" for a live method.
 */
function useAppConfig(): AppConfig | null {
  const [config, setConfig] = useState<AppConfig | null>(null);
  useEffect(() => {
    let cancelled = false;
    getApiClient()
      .operations.getAppConfig()
      .then((result) => {
        if (!cancelled) setConfig(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  return config;
}

export function PaymentAvailabilityLine({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const config = useAppConfig();
  return (
    <span>
      {t('order.cod')}
      {config !== null
        ? ONLINE_METHODS.map((method) => (
            <span key={method}>
              {' · '}
              {onlineMethodEnabled(config, method) ? (
                t(`order.${method}`)
              ) : (
                <span className="opacity-70">
                  {t(`order.${method}`)} — {t('web.checkout.comingSoon')}
                </span>
              )}
            </span>
          ))
        : null}
    </span>
  );
}

export function PaymentAvailabilityChips() {
  const { t } = useI18n();
  const config = useAppConfig();
  return (
    <ul aria-label={t('web.footer.paymentLabel')} className="mt-3 flex flex-wrap gap-2">
      <li className="rounded-full border border-line bg-[#f3f1ea] px-3.5 py-1.5 text-[13px] font-semibold text-ink">
        {t('order.cod')}
      </li>
      {config !== null
        ? ONLINE_METHODS.map((method) => {
            const enabled = onlineMethodEnabled(config, method);
            return (
              <li
                key={method}
                className={
                  enabled
                    ? 'rounded-full border border-line bg-[#f3f1ea] px-3.5 py-1.5 text-[13px] font-semibold text-ink'
                    : 'rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-muted opacity-60'
                }
              >
                {t(`order.${method}`)}
                {enabled ? null : (
                  <>
                    {' · '}
                    {t('web.checkout.comingSoon')}
                  </>
                )}
              </li>
            );
          })
        : null}
    </ul>
  );
}
