'use client';

import { ConsoleErrorPanel } from '../../components/error-panel';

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
  return <ConsoleErrorPanel onRetry={reset} digest={error.digest} />;
}
