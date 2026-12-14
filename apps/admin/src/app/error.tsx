'use client';

import { ConsoleErrorPanel } from '../components/error-panel';

/**
 * Root error boundary (T9.09): a crash outside the console segment
 * (auth pages, shell) still answers branded and bilingual with a
 * retry, inside the root layout's providers.
 */
export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center px-4 py-8">
      <ConsoleErrorPanel onRetry={reset} digest={error.digest} />
    </main>
  );
}
