import { ConsoleNotFoundPanel } from '../../components/error-panel';

/**
 * Branded 404 inside the shell (T9.09): an unknown console section
 * keeps nav and session instead of dropping to a bare framework 404.
 */
export default function ConsoleNotFound() {
  return <ConsoleNotFoundPanel />;
}
