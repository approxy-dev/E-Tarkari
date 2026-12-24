'use client';

import { useEffect, useState } from 'react';
import { localizeDigits } from '@etarkari/shared/i18n';
import { countdownLabel } from '../lib/redesign';
import { useI18n } from './i18n-provider';

/**
 * Flash-deal countdown chips (w1: `08 42 17`). Ticks once a second;
 * renders nothing once the deal ends so a stale SSR page never shows
 * a negative or frozen clock. The accessible name carries the whole
 * remaining time in words via the ends-in label.
 */
export function FlashCountdown({ endsAt, pill = false }: { endsAt: string; pill?: boolean }) {
  const { locale, t } = useI18n();
  // Starts null on server AND first client render: seeding from
  // Date.now() in the initializer made SSR text differ from the
  // hydration render every second (React #418). The effect fills
  // the label immediately after mount.
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => setLabel(countdownLabel(endsAt, Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt]);

  if (label === null) return null;
  if (pill) {
    // Sheet rail pill: "Ends in 3h 41m" (real earliest deal end).
    const [h, m] = label.split(':');
    const short = `${localizeDigits(String(Number(h)), locale === 'ne')}h ${localizeDigits(String(Number(m)), locale === 'ne')}m`;
    return (
      <span
        role="timer"
        aria-label={t('web.header.flashEndsIn', { time: localizeDigits(label, locale === 'ne') })}
        className="inline-flex items-center gap-1.5 rounded-full bg-white/55 px-3 py-1 text-sm font-medium text-ink"
      >
        <span aria-hidden="true">{'◷'}</span>
        {t('web.home.endsIn')} {short}
      </span>
    );
  }
  const parts = label.split(':');
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted">
      <span>{t('web.home.endsIn')}</span>
      <span
        role="timer"
        aria-label={t('web.header.flashEndsIn', {
          time: localizeDigits(label, locale === 'ne'),
        })}
        className="inline-flex items-center gap-1"
      >
        {parts.map((part, index) => (
          <span
            key={index}
            aria-hidden="true"
            className="rounded-md bg-accent-100 px-1.5 py-0.5 font-mono text-[13px] font-bold tabular-nums text-accent-800 ring-1 ring-accent-200"
          >
            {localizeDigits(part, locale === 'ne')}
          </span>
        ))}
      </span>
    </span>
  );
}
