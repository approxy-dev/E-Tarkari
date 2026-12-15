'use client';

import { useEffect, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { getApiClient } from '../lib/api';
import { translatorFor, type Locale } from '../lib/i18n';

/**
 * Footer support line (T11.08): the published `support_phone`
 * setting, read from `GET /app/support` in the browser so the
 * footer stays static and the number can change in admin settings
 * without a rebuild. Empty setting or a failed fetch renders
 * nothing — the call action hides everywhere until Boss staffs and
 * publishes a number (docs/policy-signoff.md §support). Same
 * pattern as the order report panel.
 */
export function FooterSupportPhone({ locale }: { locale: Locale }) {
  const t = translatorFor(locale);
  const [supportPhone, setSupportPhone] = useState('');

  useEffect(() => {
    let cancelled = false;
    void getApiClient()
      .operations.getAppSupport()
      .then((info) => {
        if (!cancelled) setSupportPhone(info.supportPhone);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (supportPhone === '') return null;
  return (
    <a
      href={`tel:${supportPhone}`}
      className="inline-flex min-h-11 items-center py-1.5 text-brand-100 hover:text-white hover:underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
    >
      {t('web.help.supportPhone', {
        phone: localizeDigits(supportPhone, locale === 'ne'),
      })}
    </a>
  );
}
