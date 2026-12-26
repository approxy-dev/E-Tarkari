'use client';

import { useEffect } from 'react';
import { ConsoleErrorPanel } from '../components/error-panel';
import { reportClientError } from '../lib/error-reporting';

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
  useEffect(() => {
    reportClientError(error, 'admin-root-error');
  }, [error]);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center bg-surface-muted px-4 py-8">
      <ConsoleErrorPanel onRetry={reset} digest={error.digest} />
    </main>
  );
}
