import { dictionaries } from '@etarkari/shared/i18n';

const checks = [
  { label: 'Monorepo boots', detail: 'pnpm dev runs API + consoles' },
  { label: 'Shared package', detail: 'enums, i18n (en/ne), money, quantity' },
  { label: 'Database', detail: 'PostGIS reachable via pnpm db:status' },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 p-8">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-wide text-brand-700">
          Phase 0 · skeleton
        </p>
        <h1 className="text-3xl font-semibold">{dictionaries.en.common.appName} Console</h1>
        <p className="text-neutral-600">
          Admin, store-owner and rider-management areas are built in Phase 6. This shell exists so
          the monorepo, shared package and CI are proven from day one.
        </p>
      </header>

      <ul className="space-y-2">
        {checks.map((check) => (
          <li
            key={check.label}
            className="flex items-start gap-3 rounded-lg border border-neutral-200 bg-white p-4"
          >
            <span aria-hidden className="mt-0.5 text-brand-600">
              ✓
            </span>
            <span>
              <span className="font-medium">{check.label}</span>
              <span className="block text-sm text-neutral-500">{check.detail}</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="text-sm text-neutral-500">
        {dictionaries.ne.common.appName} · {dictionaries.ne.store.openNow}
      </p>
    </main>
  );
}
