'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getApiClient } from '../lib/api';
import {
  ORDER_SOUND_EVENT,
  ORDER_SOUND_STORAGE_KEY,
  PENDING_BADGE_POLL_INTERVAL_MS,
  newPendingIds,
  pendingDocumentTitle,
  pendingIdSet,
  shouldPoll,
  soundEnabledFromStored,
} from '../lib/orders';
import { useI18n } from './i18n-provider';
import { useSession } from './session-provider';

/**
 * Pending-order badge + sound (T9.04). Polls the selected store's
 * pending queue on every console page (ADR 0022 polling; the store
 * queue carries no ETag yet) so the nav badge, the document title and
 * the new-order beep work wherever the store person is, not only on
 * the orders page. Polling pauses while the tab is hidden and resumes
 * immediately on return; the first load (and each store switch) is a
 * silent baseline. The beep is a Web Audio oscillator — no asset, no
 * dependency — created/resumed only after a user interaction, and it
 * degrades silently when the browser refuses. The mute preference
 * lives in localStorage; the orders page toggle writes it and fires
 * {@link ORDER_SOUND_EVENT}.
 */

interface PendingOrdersValue {
  pendingCount: number;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
}

const PendingOrdersContext = createContext<PendingOrdersValue>({
  pendingCount: 0,
  soundEnabled: true,
  setSoundEnabled: () => undefined,
});

export function usePendingOrders(): PendingOrdersValue {
  return useContext(PendingOrdersContext);
}

function readSoundEnabled(): boolean {
  try {
    return soundEnabledFromStored(window.localStorage.getItem(ORDER_SOUND_STORAGE_KEY));
  } catch {
    return true;
  }
}

/** Two-tone beep; silently does nothing without interaction/permission. */
function beep(audioRef: { current: AudioContext | null }): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor === undefined) return;
    audioRef.current ??= new Ctor();
    const ctx = audioRef.current;
    if (ctx.state === 'suspended') void ctx.resume();
    if (ctx.state !== 'running') return;
    const start = ctx.currentTime;
    for (const [offset, frequency] of [
      [0, 880],
      [0.18, 1174.66],
    ] as const) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.12, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.16);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.17);
    }
  } catch {
    // Audio unavailable: the badge and announcement still carry it.
  }
}

export function PendingOrdersProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { status, user, selectedStore } = useSession();
  // Polling stops the moment the session ends (logout or expiry,
  // T9.09): no signed-in store, no interval, badge cleared below.
  const storeId =
    status === 'authenticated' && user !== null && user.role !== 'admin'
      ? (selectedStore?.id ?? null)
      : null;
  const [pendingCount, setPendingCount] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const previousIds = useRef<Set<string> | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const interacted = useRef(false);
  const baseTitle = useRef<string | null>(null);
  const soundRef = useRef(true);

  useEffect(() => {
    setSoundEnabledState(readSoundEnabled());
    const onChange = () => setSoundEnabledState(readSoundEnabled());
    const onInteract = () => {
      interacted.current = true;
    };
    window.addEventListener(ORDER_SOUND_EVENT, onChange);
    window.addEventListener('pointerdown', onInteract);
    window.addEventListener('keydown', onInteract);
    return () => {
      window.removeEventListener(ORDER_SOUND_EVENT, onChange);
      window.removeEventListener('pointerdown', onInteract);
      window.removeEventListener('keydown', onInteract);
    };
  }, []);

  useEffect(() => {
    soundRef.current = soundEnabled;
  }, [soundEnabled]);

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    try {
      window.localStorage.setItem(ORDER_SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
      // Preference just will not persist.
    }
    window.dispatchEvent(new Event(ORDER_SOUND_EVENT));
  }, []);

  useEffect(() => {
    previousIds.current = null;
    setPendingCount(0);
    setAnnouncement('');
    if (storeId === null) return;
    let cancelled = false;

    const poll = async () => {
      if (!shouldPoll(document.visibilityState)) return;
      try {
        const page = await getApiClient().operations.listStoreOrders({
          path: { id: storeId },
          query: { status: 'pending', limit: 100 },
        });
        if (cancelled) return;
        const fresh = newPendingIds(previousIds.current, page.items);
        previousIds.current = pendingIdSet(page.items);
        setPendingCount(page.items.length);
        if (fresh.length > 0) {
          const first = page.items.find((order) => order.id === fresh[0]);
          setAnnouncement(
            t('console.orders.newPending', {
              number: first?.orderNumber ?? '',
              count: page.items.length,
            }),
          );
          if (soundRef.current && interacted.current) beep(audioRef);
        }
      } catch {
        // Badge polling is best-effort; the orders page surfaces errors.
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), PENDING_BADGE_POLL_INTERVAL_MS);
    const onVisible = () => {
      if (shouldPoll(document.visibilityState)) void poll();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [storeId, t]);

  // Document-title badge, restored when nothing is pending / on unmount.
  useEffect(() => {
    baseTitle.current ??= pendingDocumentTitle(document.title, 0);
    document.title = pendingDocumentTitle(baseTitle.current, pendingCount);
    return () => {
      if (baseTitle.current !== null) document.title = baseTitle.current;
    };
  }, [pendingCount]);

  return (
    <PendingOrdersContext.Provider value={{ pendingCount, soundEnabled, setSoundEnabled }}>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {children}
    </PendingOrdersContext.Provider>
  );
}
