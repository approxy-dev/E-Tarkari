'use client';

import type { ReactNode } from 'react';

/**
 * Sheet primitives (Stitch): separate white stat cards, status pill
 * with dot, page header. One definition so dashboard / orders / KYC /
 * rider 360 / queues / payouts / store console all measure the same.
 * Delta lines render as chips, not paragraphs.
 */

export interface SheetStat {
  label: string;
  value: ReactNode;
  /** Coloured middle line (delta / alert), sheet-style. */
  delta?: ReactNode;
  deltaTone?: 'ok' | 'warn' | 'danger' | 'muted';
  sub?: ReactNode;
  href?: string;
}

const DELTA_TONES = {
  ok: 'text-brand-700',
  warn: 'text-accent-700',
  danger: 'text-danger-700',
  muted: 'text-ink-muted',
} as const;

export function SheetStats({ stats }: { stats: SheetStat[] }) {
  return (
    <div className="sheet-stats">
      {stats.map((stat) => {
        const body = (
          <>
            <p className="sheet-stat-label">{stat.label}</p>
            <p className="sheet-stat-value">{stat.value}</p>
            {stat.delta ? (
              <p className="mt-2">
                <span
                  className={`inline-flex max-w-full items-center rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold ${DELTA_TONES[stat.deltaTone ?? 'ok']}`}
                >
                  <span className="min-w-0 break-words">{stat.delta}</span>
                </span>
              </p>
            ) : null}
            {stat.sub ? (
              <p className="mt-2 break-words text-[13px] leading-5 text-ink-muted">{stat.sub}</p>
            ) : null}
          </>
        );
        return stat.href ? (
          <a
            key={stat.label}
            href={stat.href}
            className="sheet-stat block transition hover:border-brand-600/40 hover:bg-brand-50/50"
          >
            {body}
          </a>
        ) : (
          <div key={stat.label} className="sheet-stat">
            {body}
          </div>
        );
      })}
    </div>
  );
}

export type PillTone = 'ok' | 'warn' | 'danger' | 'muted' | 'info';

const PILL_TONES: Record<PillTone, string> = {
  ok: 'bg-[#dcf2e3] text-[#14532d]',
  warn: 'bg-[#fdeecd] text-[#8a5a00]',
  danger: 'bg-[#fde3e0] text-[#9c1c14]',
  muted: 'bg-[#eef0ea] text-ink-muted',
  info: 'bg-brand-50 text-brand-900',
};

const DOT_TONES: Record<PillTone, string> = {
  ok: 'bg-brand-600',
  warn: 'bg-[#d97706]',
  danger: 'bg-[#dc2626]',
  muted: 'bg-[#9aa79c]',
  info: 'bg-brand-600',
};

export function SheetPill({ tone, children }: { tone: PillTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${PILL_TONES[tone]}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT_TONES[tone]}`} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

/** Page header: Baloo title, one muted line, actions right (wrap below on phones). */
export function SheetHeader({
  title,
  subtitle,
  actions,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="console-page-title">{title}</h1>
        {subtitle ? (
          <p className="mt-1 max-w-2xl break-words text-sm text-ink-muted">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>
      ) : null}
    </header>
  );
}
