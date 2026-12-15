import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { localizeDigits } from '@etarkari/shared/i18n';
import { localePath, parseLocale, translatorFor } from '../lib/i18n';
import { LEGAL_DRAFT_STATUS, LEGAL_ROUTES, LEGAL_SECTIONS, type LegalDocument } from '../lib/legal';
import { pageMetadata } from '../lib/seo';
import { fetchAppConfig } from '../lib/server-discovery';

/**
 * One legal document (T11.08), rendered for /terms, /privacy and
 * /refund from the shared dictionaries. DRAFT pending owner/legal
 * sign-off (docs/policy-signoff.md): the draft status is carried in
 * the page metadata and lib/legal.ts, deliberately not as a visible
 * banner — Boss decides if pilot customers see one. The support
 * line reads the published `support_phone` from `GET /app/config`
 * exactly like Help; no number is invented here, and an API failure
 * hides the number, never the page.
 */
export async function legalMetadata(
  document: LegalDocument,
  params: Promise<{ locale: string }>,
): Promise<Metadata> {
  const locale = parseLocale((await params).locale);
  if (locale === null) return {};
  const t = translatorFor(locale);
  const route = LEGAL_ROUTES.find((entry) => entry.document === document)?.route ?? '/terms';
  return {
    ...pageMetadata({
      locale,
      route,
      title: t(`web.legal.${document}.title`),
      description: t(`web.legal.${document}.description`),
    }),
    other: { 'etarkari:legal-status': LEGAL_DRAFT_STATUS },
  };
}

export async function LegalPage({
  document,
  params,
}: {
  document: LegalDocument;
  params: Promise<{ locale: string }>;
}) {
  const locale = parseLocale((await params).locale);
  if (locale === null) notFound();
  const t = translatorFor(locale);
  const config = await fetchAppConfig(locale);
  const supportPhone = config.ok ? config.data.supportPhone : '';

  return (
    <div className="mx-auto max-w-3xl px-3 py-6 sm:px-4 sm:py-8">
      <h1 className="text-[26px] font-extrabold tracking-tight text-ink sm:text-[32px]">
        {t(`web.legal.${document}.title`)}
      </h1>
      <p className="mt-2 leading-relaxed text-ink-muted">
        {t(`web.legal.${document}.description`)}
      </p>
      <p className="mt-1 text-sm text-ink-muted">{t('web.legal.lastUpdated')}</p>
      {LEGAL_SECTIONS[document].map((section) => (
        <section
          key={section}
          className="mt-4 rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 className="text-lg font-extrabold tracking-tight text-ink">
            {t(`web.legal.${document}.s${section}Title`)}
          </h2>
          <p className="mt-2 leading-relaxed text-ink-muted">
            {t(`web.legal.${document}.s${section}Body`)}
          </p>
        </section>
      ))}
      <p className="mt-10 text-ink-muted">
        {supportPhone !== '' ? (
          <>
            {t('web.legal.supportLine', {
              phone: localizeDigits(supportPhone, locale === 'ne'),
            })}{' '}
            <a
              href={`tel:${supportPhone}`}
              className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              {localizeDigits(supportPhone, locale === 'ne')}
            </a>
          </>
        ) : (
          t('web.legal.supportLineNoPhone')
        )}
      </p>
      <nav aria-label={t('web.legal.terms.title')} className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
        {LEGAL_ROUTES.filter((entry) => entry.document !== document).map((entry) => (
          <Link
            key={entry.document}
            href={localePath(locale, entry.route)}
            className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t(`web.legal.${entry.document}.title`)}
          </Link>
        ))}
        <Link
          href={localePath(locale, '/help')}
          className="inline-flex min-h-10 items-center py-2 font-medium text-brand-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t('web.nav.help')}
        </Link>
      </nav>
    </div>
  );
}
