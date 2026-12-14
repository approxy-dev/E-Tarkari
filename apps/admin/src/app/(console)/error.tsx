'use client';

import { useEffect } from 'react';
import { ConsoleErrorPanel } from '../../components/error-panel';
import { reportClientError } from '../../lib/error-reporting';

/**
 * Console-segment error boundary (T9.09): a section crash renders
 * this panel inside the shell, so nav, store picker and session
 * survive and only the failed screen needs the retry.
 */
export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportClientError(error, 'admin-console-error');
  }, [error]);
  return <ConsoleErrorPanel onRetry={reset} digest={error.digest} />;
}
