'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { renderApiError, type RenderedApiError } from '../lib/errors';
import { useI18n } from './i18n-provider';

/**
 * Toast seam (T8.01): the minimal transient-message surface later tasks
 * (cart, checkout, orders) report through, instead of each inventing one.
 *
 * `pushError` is the important half: it takes whatever a typed-client call
 * rejected with and renders `errors.<CODE>` in the active locale via
 * {@link renderApiError} — call sites never format error text themselves.
 * Toasts auto-dismiss, are dismissible, and announce without focus
 * theft: info/success through a polite live region, errors through a
 * separate assertive one (T8.08 — an `alert` nested inside a polite
 * region announces inconsistently across screen readers).
 */
export type ToastKind = 'info' | 'success' | 'error';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

export interface ToastContextValue {
  push: (message: string, kind?: ToastKind) => void;
  /** Renders an API/unknown error localised; returns the rendered shape. */
  pushError: (error: unknown) => RenderedApiError;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const AUTO_DISMISS_MS = 6000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const { locale, t } = useI18n();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (message: string, kind: ToastKind = 'info') => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-2), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), AUTO_DISMISS_MS);
    },
    [dismiss],
  );

  const pushError = useCallback(
    (error: unknown): RenderedApiError => {
      const rendered = renderApiError(error, locale);
      push(rendered.message, 'error');
      return rendered;
    },
    [locale, push],
  );

  const value = useMemo<ToastContextValue>(
    () => ({ push, pushError, dismiss }),
    [push, pushError, dismiss],
  );

  const renderToast = (toast: Toast) => (
    <div
      key={toast.id}
      className={`pointer-events-auto flex w-full max-w-[min(28rem,calc(100vw-2rem))] items-start gap-3 rounded-lg px-4 py-3 text-sm shadow-lg ${
        toast.kind === 'error'
          ? 'bg-danger-700 text-white'
          : toast.kind === 'success'
            ? 'bg-brand-700 text-white'
            : 'bg-neutral-900 text-white'
      }`}
    >
      <p className="flex-1">{toast.message}</p>
      <button
        type="button"
        aria-label={t('common.close')}
        onClick={() => dismiss(toast.id)}
        className="rounded px-1 font-semibold leading-none hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-label={t('web.toast.regionLabel')}
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
      >
        <div aria-live="assertive" className="flex w-full flex-col items-center gap-2">
          {toasts.filter((toast) => toast.kind === 'error').map(renderToast)}
        </div>
        <div aria-live="polite" className="flex w-full flex-col items-center gap-2">
          {toasts.filter((toast) => toast.kind !== 'error').map(renderToast)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const value = useContext(ToastContext);
  if (value === null) {
    throw new Error('useToast must be used inside <ToastProvider>');
  }
  return value;
}
