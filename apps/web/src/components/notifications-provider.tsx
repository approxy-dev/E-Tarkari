'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { NOTIFICATION_POLL_MS, shouldPollNotifications, unreadAfterMarkRead } from '../lib/account';
import { getApiClient } from '../lib/api';
import { useSession } from './session-provider';

/**
 * Unread-notification badge state (T8.07, API T7.07).
 *
 * One count shared by the header bell and the inbox, so marking
 * read in the inbox moves the badge immediately. Refresh
 * triggers: sign-in, a 60s poll while the tab is visible, window
 * focus, and visibility return — the cheap `unread-count` read,
 * never the inbox list. Failures keep the last known count (a
 * stale badge beats a flickering one); anonymous visitors fetch
 * nothing and show no bell.
 */
export interface NotificationsContextValue {
  /** Null while unknown (anonymous, or first fetch in flight). */
  unreadCount: number | null;
  refresh: () => Promise<void>;
  /** Local adjustment after the inbox marks one/all read. */
  noteMarkedRead: (wasUnread: boolean) => void;
  noteMarkedAllRead: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const seq = useRef(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  const refresh = useCallback(async () => {
    if (statusRef.current !== 'authenticated') return;
    const mine = ++seq.current;
    try {
      const result = await getApiClient().operations.getUnreadNotificationCount();
      if (mine === seq.current && statusRef.current === 'authenticated') {
        setUnreadCount(result.unreadCount);
      }
    } catch {
      // Keep the last known count; the next poll/focus retries.
    }
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') {
      seq.current += 1;
      setUnreadCount(null);
      return;
    }
    void refresh();
    const timer = window.setInterval(() => {
      if (shouldPollNotifications(statusRef.current, document.visibilityState)) {
        void refresh();
      }
    }, NOTIFICATION_POLL_MS);
    const onFocus = () => void refresh();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [status, refresh]);

  const noteMarkedRead = useCallback((wasUnread: boolean) => {
    setUnreadCount((current) => unreadAfterMarkRead(current, wasUnread));
  }, []);

  const noteMarkedAllRead = useCallback(() => {
    setUnreadCount((current) => (current === null ? null : 0));
  }, []);

  const value = useMemo<NotificationsContextValue>(
    () => ({ unreadCount, refresh, noteMarkedRead, noteMarkedAllRead }),
    [unreadCount, refresh, noteMarkedRead, noteMarkedAllRead],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const value = useContext(NotificationsContext);
  if (value === null) {
    throw new Error('useNotifications must be used inside <NotificationsProvider>');
  }
  return value;
}
