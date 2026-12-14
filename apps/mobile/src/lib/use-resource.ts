import { useCallback, useEffect, useRef, useState } from 'react';
import { renderApiError, type RenderedApiError } from './errors';
import type { Locale } from './i18n';

/**
 * One async resource with the app's classified states (T10.03,
 * following admin T9.09): loading / ready / error+retry, where the
 * error is the rendered envelope (network failures read as
 * `common.networkError`, never raw exception text). `refresh` is
 * the pull-to-refresh path: it keeps current data on screen while
 * refetching and only replaces it on success. A changing `key`
 * (filter signature, pin, locale-independent inputs) restarts the
 * load; stale responses are dropped by sequence number.
 */
export type ResourceState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; error: RenderedApiError };

export interface Resource<T> {
  state: ResourceState<T>;
  refreshing: boolean;
  reload: () => void;
  refresh: () => void;
}

export function useResource<T>(key: string, loader: () => Promise<T>, locale: Locale): Resource<T> {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const sequence = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const run = useCallback((mode: 'load' | 'refresh') => {
    const ticket = ++sequence.current;
    if (mode === 'load') setState({ status: 'loading' });
    else setRefreshing(true);
    loaderRef
      .current()
      .then((data) => {
        if (sequence.current !== ticket) return;
        setState({ status: 'ready', data });
      })
      .catch((error: unknown) => {
        if (sequence.current !== ticket) return;
        // A failed refresh keeps the data already on screen; the
        // classified error only replaces an empty screen. Callers
        // that need the failure surfaced use their own banner.
        setState((previous) =>
          mode === 'refresh' && previous.status === 'ready'
            ? previous
            : { status: 'error', error: renderApiError(error, localeRef.current) },
        );
      })
      .finally(() => {
        if (sequence.current === ticket) setRefreshing(false);
      });
  }, []);

  useEffect(() => {
    run('load');
  }, [key, run]);

  const reload = useCallback(() => run('load'), [run]);
  const refresh = useCallback(() => run('refresh'), [run]);

  return { state, refreshing, reload, refresh };
}
