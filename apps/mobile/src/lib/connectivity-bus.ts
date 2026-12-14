/**
 * Request-outcome bus (T10.09): the API client's fetch seam
 * reports every answered request and every transport failure
 * here, and the connectivity provider folds them into the
 * online/suspect/offline machine (offline.ts). Kept dependency-
 * free so api.ts can report without importing the provider.
 */

export type RequestOutcome = 'answered' | 'network-failure';

type Listener = (outcome: RequestOutcome) => void;

const listeners = new Set<Listener>();

export function reportRequestOutcome(outcome: RequestOutcome): void {
  for (const listener of listeners) listener(outcome);
}

export function subscribeRequestOutcomes(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
