import { ConsoleNotFoundPanel } from '../components/error-panel';

/** Branded 404 for unknown routes outside the console segment (T9.09). */
export default function RootNotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center bg-surface-muted px-4 py-8">
      <ConsoleNotFoundPanel />
    </main>
  );
}
