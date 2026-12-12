import { dictionaries } from '@etarkari/shared/i18n';

/**
 * Phase 0 placeholder storefront. The real SSR catalog, cart and checkout are
 * Phase 7B (P1) and reuse this shell with bilingual routes /en and /ne.
 */
export default function HomePage() {
  const en = dictionaries.en;
  const ne = dictionaries.ne;

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 p-8">
      <header className="space-y-3">
        <h1 className="text-4xl font-semibold tracking-tight">{en.common.appName}</h1>
        <p className="text-lg text-neutral-600">
          {en.common.emptyState} — storefront arrives in Phase 7B.
        </p>
      </header>

      <div className="flex gap-3">
        <a
          className="rounded-lg bg-brand-600 px-5 py-3 font-medium text-white hover:bg-brand-700"
          href="/en"
        >
          English
        </a>
        <a
          className="rounded-lg border border-neutral-300 px-5 py-3 font-medium hover:bg-neutral-100"
          href="/ne"
        >
          {ne.common.language} · नेपाली
        </a>
      </div>

      <p className="text-sm text-neutral-500">
        {en.order.cod} · {en.order.esewa} · {en.order.khalti}
      </p>
    </main>
  );
}
