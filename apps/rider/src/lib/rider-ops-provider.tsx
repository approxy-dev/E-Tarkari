import { ApiClientError } from '@etarkari/shared/api-types';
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
import { AccessibilityInfo, AppState, Vibration } from 'react-native';
import { getApiClient } from './api';
import { useApp } from './app-provider';
import {
  createStreamerState,
  liveOffers,
  mapClaimError,
  mapCodeError,
  mapOfferError,
  nextOfferExpiryClientMs,
  opsPollDelayMs,
  opsPollingFor,
  serverOffsetMs,
  shouldStream,
  STREAM_RULES,
  streamerFailed,
  streamerOfferFix,
  streamerSent,
  streamerTick,
  todaySummary,
  STREAM_TICK_MS,
  type OpsPollKind,
  type Pin,
  type RiderAssignmentOffer,
  type RiderAvailableOrder,
  type RiderCurrentOrder,
  type RiderDeliveryCompletion,
  type StreamerState,
  type TodaySummary,
} from './rider-ops';
import { useConnectivity } from './connectivity-provider';
import {
  emptyLocationQueue,
  enqueueLocationPoint,
  isNetworkFailure,
  locationFlushDecision,
  readCache,
  serverActionBlocked,
  shouldRefreshOnReconnect,
  type LocationQueue,
} from './offline';
import { useRider } from './rider-provider';

/**
 * Rider operations state (T10.07), mounted inside the rider
 * group under {@link RiderProvider}: dispatch offers, the pull
 * list, the current delivery, today's summary and the location
 * streamer — everything that must keep running while the rider
 * is online/busy, whichever tab they are on.
 *
 * - Polling is foreground-only with per-surface cadence, failure
 *   backoff and Retry-After floors (`rider-ops.ts`); returning
 *   to the foreground re-reads immediately. Offers re-read every
 *   5 s while online (the bucket's designed cadence); an offer
 *   that lapses locally between polls recovers to the available
 *   list at its expiry instant, not at the next poll.
 * - The streamer pings through the pure throttle: GPS fixes via
 *   the location seam when permission is granted, otherwise the
 *   rider's explicitly chosen manual area re-pinged on the
 *   heartbeat. It pauses in the background and offline; precise
 *   coordinates are never logged or persisted.
 * - Mutations update state from the API's own answers (current
 *   order, completion, drop result) and re-read the profile so
 *   availability flips (busy/online) render from server truth.
 *   Accepting/claiming the first assignment is the deferred push
 *   permission moment (T10.02) — never during the countdown.
 * - A new offer vibrates (React Native core, no dependency) and
 *   announces itself to assistive tech; the countdown card is
 *   the visual surface.
 */

export interface OpsResource<T> {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: T | null;
  error: unknown;
  /** True while the shown data is the saved offline copy. */
  fromCache?: boolean;
  savedAtMs?: number;
}

function idleResource<T>(): OpsResource<T> {
  return { status: 'idle', data: null, error: null };
}

/** Seeds an ops surface from its saved copy for offline surfing. */
function cachedResource<T>(cacheKey: string): OpsResource<T> {
  const hit = readCache.get<T>(cacheKey);
  return hit === null
    ? idleResource()
    : { status: 'ready', data: hit.data, error: null, fromCache: true, savedAtMs: hit.storedAtMs };
}

export type SharingSource = 'gps' | 'manual' | 'unknown';

export interface SharingState {
  source: SharingSource;
  /** When the last ping landed (client ms), or null this session. */
  lastPingAtMs: number | null;
  /** GPS was expected but the last fix failed; manual area offered. */
  gpsProblem: boolean;
  /** Location points saved on-device while offline (T10.09). */
  queuedLocationCount: number;
}

export type OpsActionResult = { ok: true } | { ok: false; error: unknown };

interface RiderOpsState {
  offers: OpsResource<RiderAssignmentOffer[]>;
  /** Server-clock offset captured with the offers read (countdown). */
  serverOffsetMs: number;
  available: OpsResource<{ items: RiderAvailableOrder[]; radiusM: number }>;
  /** Ready with data null = no active delivery (the API's 404). */
  current: OpsResource<RiderCurrentOrder | null>;
  today: OpsResource<TodaySummary>;
  completion: RiderDeliveryCompletion | null;
  dismissCompletion: () => void;
  notice: string | null;
  dismissNotice: () => void;
  sharing: SharingState;
  /** Action key in flight (`accept:<id>`, `claim:<id>`, `pickup`, …). */
  busyAction: string | null;
  refreshOps: () => Promise<void>;
  noteOnlinePin: (pin: Pin, source: 'gps' | 'manual') => void;
  updateManualPin: (pin: Pin) => Promise<OpsActionResult>;
  acceptOffer: (offerId: string) => Promise<OpsActionResult>;
  rejectOffer: (offerId: string) => Promise<OpsActionResult>;
  claimOrder: (orderId: string) => Promise<OpsActionResult>;
  pickUp: (orderId: string) => Promise<OpsActionResult>;
  verifyCode: (orderId: string, code: string) => Promise<OpsActionResult>;
  deliver: (orderId: string) => Promise<OpsActionResult>;
  drop: (orderId: string, reason: string | null) => Promise<OpsActionResult>;
  reportFailure: (orderId: string, reason: string) => Promise<OpsActionResult>;
}

const RiderOpsContext = createContext<RiderOpsState | null>(null);

export function useRiderOps(): RiderOpsState {
  const state = useContext(RiderOpsContext);
  if (state === null) throw new Error('useRiderOps outside RiderOpsProvider');
  return state;
}

function errorCode(error: unknown): string {
  return error instanceof ApiClientError ? error.code : 'INTERNAL_ERROR';
}

function errorParams(error: unknown): Record<string, unknown> | null {
  return error instanceof ApiClientError
    ? ((error.params as Record<string, unknown> | undefined) ?? null)
    : null;
}

function retryAfterOf(error: unknown): number | null {
  return error instanceof ApiClientError ? error.retryAfterSeconds : null;
}

export function RiderOpsProvider({ children }: { children: ReactNode }) {
  const { t, requestPushPermission } = useApp();
  const { profile, refresh: refreshProfile, locationProvider } = useRider();

  const approved = profile?.kycStatus === 'approved';
  const status = profile?.status ?? 'offline';

  const [offers, setOffers] = useState<OpsResource<RiderAssignmentOffer[]>>(() =>
    cachedResource('rider-offers'),
  );
  const [offsetMs, setOffsetMs] = useState(0);
  const [available, setAvailable] = useState<
    OpsResource<{ items: RiderAvailableOrder[]; radiusM: number }>
  >(() => cachedResource('rider-available'));
  const [current, setCurrent] = useState<OpsResource<RiderCurrentOrder | null>>(() =>
    cachedResource('rider-current'),
  );
  const [today, setToday] = useState<OpsResource<TodaySummary>>(() =>
    cachedResource('rider-today'),
  );
  const [completion, setCompletion] = useState<RiderDeliveryCompletion | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { offline, state: connectivityState } = useConnectivity();
  const offlineRef = useRef(offline);
  offlineRef.current = offline;
  const locationQueueRef = useRef<LocationQueue>(emptyLocationQueue);
  const [sharing, setSharing] = useState<SharingState>({
    source: 'unknown',
    lastPingAtMs: null,
    gpsProblem: false,
    queuedLocationCount: 0,
  });
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [appState, setAppState] = useState<string>(AppState.currentState ?? 'active');

  const tRef = useRef(t);
  tRef.current = t;
  const statusRef = useRef(status);
  statusRef.current = status;
  const failuresRef = useRef<Record<OpsPollKind, number>>({ offers: 0, available: 0, current: 0 });
  const retryAfterRef = useRef<Record<OpsPollKind, number | null>>({
    offers: null,
    available: null,
    current: null,
  });
  const inFlightRef = useRef<Record<OpsPollKind, boolean>>({
    offers: false,
    available: false,
    current: false,
  });
  const currentRef = useRef<RiderCurrentOrder | null>(null);
  const expectedClearRef = useRef(false);
  const knownOfferIdsRef = useRef<Set<string>>(new Set());
  const streamerRef = useRef<StreamerState>(createStreamerState());
  const sharingSourceRef = useRef<SharingSource>('unknown');
  const pingInFlightRef = useRef(false);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => subscription.remove();
  }, []);

  const setSharingSource = useCallback((source: SharingSource) => {
    sharingSourceRef.current = source;
    setSharing((previous) => ({ ...previous, source }));
  }, []);

  // ---- loaders -----------------------------------------------------------------

  const loadOffers = useCallback(async (): Promise<void> => {
    if (inFlightRef.current.offers) return;
    inFlightRef.current.offers = true;
    setOffers((previous) =>
      previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null },
    );
    try {
      const meta = await getApiClient().requestWithMeta('listRiderAssignments');
      const items = meta.body?.items ?? [];
      const offset = serverOffsetMs(meta.headers.get('date'), Date.now());
      setOffsetMs(offset);
      failuresRef.current.offers = 0;
      retryAfterRef.current.offers = null;
      // A genuinely new offer: vibrate + announce. The countdown
      // card is the visual surface; there is no sound dependency.
      const live = liveOffers(items, Date.now(), offset);
      const fresh = live.filter((offer) => !knownOfferIdsRef.current.has(offer.id));
      knownOfferIdsRef.current = new Set(live.map((offer) => offer.id));
      if (fresh.length > 0 && statusRef.current === 'online') {
        try {
          Vibration.vibrate([0, 250, 120, 250]);
        } catch {
          // Vibration is best-effort (web has none).
        }
        AccessibilityInfo.announceForAccessibility(tRef.current('mobile.riderOfferAnnounce'));
      }
      readCache.set('rider-offers', items);
      setOffers({ status: 'ready', data: items, error: null });
    } catch (error) {
      failuresRef.current.offers += 1;
      retryAfterRef.current.offers = retryAfterOf(error);
      setOffers((previous) =>
        previous.status === 'ready' ? previous : { status: 'error', data: null, error },
      );
    } finally {
      inFlightRef.current.offers = false;
    }
  }, []);

  const loadAvailable = useCallback(async (): Promise<void> => {
    if (inFlightRef.current.available) return;
    inFlightRef.current.available = true;
    setAvailable((previous) =>
      previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null },
    );
    try {
      const result = await getApiClient().operations.listRiderAvailableOrders();
      failuresRef.current.available = 0;
      retryAfterRef.current.available = null;
      readCache.set('rider-available', { items: result.items, radiusM: result.radiusM });
      setAvailable({
        status: 'ready',
        data: { items: result.items, radiusM: result.radiusM },
        error: null,
      });
    } catch (error) {
      failuresRef.current.available += 1;
      retryAfterRef.current.available = retryAfterOf(error);
      setAvailable((previous) =>
        previous.status === 'ready' ? previous : { status: 'error', data: null, error },
      );
    } finally {
      inFlightRef.current.available = false;
    }
  }, []);

  const loadToday = useCallback(async (): Promise<void> => {
    setToday((previous) =>
      previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null },
    );
    try {
      const [balance, earnings] = await Promise.all([
        getApiClient().operations.getMyRiderBalance(),
        getApiClient().operations.listMyRiderEarnings({ query: { limit: 100 } }),
      ]);
      const summary = todaySummary({
        earnings: earnings.items,
        earningsHasMore: earnings.nextCursor !== null,
        balance,
        now: new Date(),
      });
      readCache.set('rider-today', summary);
      readCache.set('rider-balance', balance);
      setToday({ status: 'ready', data: summary, error: null });
    } catch (error) {
      setToday((previous) =>
        previous.status === 'ready' ? previous : { status: 'error', data: null, error },
      );
    }
  }, []);

  const loadCurrent = useCallback(async (): Promise<void> => {
    if (inFlightRef.current.current) return;
    inFlightRef.current.current = true;
    setCurrent((previous) =>
      previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null },
    );
    try {
      const order = await getApiClient().operations.getRiderCurrentOrder();
      failuresRef.current.current = 0;
      retryAfterRef.current.current = null;
      currentRef.current = order;
      readCache.set('rider-current', order);
      setCurrent({ status: 'ready', data: order, error: null });
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        // No active delivery — a state, not an error. If one was
        // in hand and we did not finish it ourselves, the store/
        // admin closed it (failed-delivery confirm, cancel): say
        // so and re-read availability + today's figures.
        failuresRef.current.current = 0;
        retryAfterRef.current.current = null;
        const previous = currentRef.current;
        currentRef.current = null;
        readCache.invalidate('rider-current');
        setCurrent({ status: 'ready', data: null, error: null });
        if (previous !== null && !expectedClearRef.current) {
          setNotice(
            tRef.current(
              previous.deliveryFailure !== null
                ? 'mobile.riderFailureConfirmed'
                : 'mobile.riderDeliveryClosed',
            ),
          );
          void refreshProfile().catch(() => undefined);
          void loadToday();
        }
        expectedClearRef.current = false;
        return;
      }
      failuresRef.current.current += 1;
      retryAfterRef.current.current = retryAfterOf(error);
      setCurrent((previous) =>
        previous.status === 'ready' ? previous : { status: 'error', data: null, error },
      );
    } finally {
      inFlightRef.current.current = false;
    }
  }, [loadToday, refreshProfile]);

  // ---- polling loops --------------------------------------------------------------

  const hasCurrent = current.status === 'ready' && current.data !== null;
  const polling = opsPollingFor(status, hasCurrent);

  const usePollLoop = (kind: OpsPollKind, enabled: boolean, load: () => Promise<void>) => {
    useEffect(() => {
      if (!approved || !enabled || appState !== 'active') return;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const run = async () => {
        await load();
        if (cancelled) return;
        timer = setTimeout(
          () => void run(),
          opsPollDelayMs({
            kind,
            consecutiveFailures: failuresRef.current[kind],
            retryAfterSeconds: retryAfterRef.current[kind],
          }),
        );
      };
      void run();
      return () => {
        cancelled = true;
        if (timer !== null) clearTimeout(timer);
      };
    }, [approved, enabled, appState, kind, load]);
  };

  usePollLoop('offers', polling.offers, loadOffers);
  usePollLoop('available', polling.available, loadAvailable);
  usePollLoop('current', polling.current, loadCurrent);

  // First approved read of today's figures; refreshed after a
  // delivery lands and on pull-to-refresh, not polled.
  const todayLoadedRef = useRef(false);
  useEffect(() => {
    if (approved && !todayLoadedRef.current) {
      todayLoadedRef.current = true;
      void loadToday();
      // One current-delivery read even while offline: a rider
      // forced offline mid-delivery (KYC/licence) still holds the
      // order, and finding it enables its polling above.
      void loadCurrent();
    }
    if (!approved) todayLoadedRef.current = false;
  }, [approved, loadToday, loadCurrent]);

  // Going offline ends the offer/pull surfaces and the streamer;
  // the next online starts from a fresh pin choice.
  useEffect(() => {
    if (status === 'offline') {
      knownOfferIdsRef.current = new Set();
      setOffers(idleResource());
      setAvailable(idleResource());
      streamerRef.current = createStreamerState();
      locationQueueRef.current = emptyLocationQueue;
      setSharing({
        source: 'unknown',
        lastPingAtMs: null,
        gpsProblem: false,
        queuedLocationCount: 0,
      });
      sharingSourceRef.current = 'unknown';
    }
  }, [status]);

  // Offer expiry recovery: at the lapse instant, re-read offers +
  // the pull list so the rider lands on claimable work, and say
  // what happened. The accept call would answer the same truth.
  useEffect(() => {
    if (status !== 'online' || offers.status !== 'ready' || offers.data === null) return;
    const expiryAt = nextOfferExpiryClientMs(offers.data, Date.now(), offsetMs);
    if (expiryAt === null) return;
    const delay = Math.max(0, expiryAt - Date.now()) + 250;
    const timer = setTimeout(() => {
      setNotice(tRef.current('mobile.riderOfferExpired'));
      knownOfferIdsRef.current = new Set();
      void loadOffers();
      void loadAvailable();
    }, delay);
    return () => clearTimeout(timer);
  }, [status, offers, offsetMs, loadOffers, loadAvailable]);

  // ---- location streamer -------------------------------------------------------------

  const queueLocationPoint = useCallback((pin: Pin) => {
    locationQueueRef.current = enqueueLocationPoint(locationQueueRef.current, {
      latitude: pin.latitude,
      longitude: pin.longitude,
      atMs: Date.now(),
    });
    const count = locationQueueRef.current.points.length;
    setSharing((previous) => ({ ...previous, queuedLocationCount: count }));
  }, []);

  const sendPing = useCallback(
    async (pin: Pin): Promise<boolean> => {
      if (pingInFlightRef.current) return false;
      pingInFlightRef.current = true;
      try {
        const result = await getApiClient().operations.recordRiderLocation({ body: pin });
        streamerRef.current = streamerSent(streamerRef.current, pin, Date.now());
        setSharing((previous) => ({ ...previous, lastPingAtMs: Date.now(), gpsProblem: false }));
        if (result.status !== statusRef.current) {
          // Forced offline / busy flip server-side: re-read truth.
          void refreshProfile().catch(() => undefined);
        }
        return true;
      } catch (error) {
        streamerRef.current = streamerFailed(
          streamerRef.current,
          pin,
          Date.now(),
          retryAfterOf(error),
        );
        // Transport failure: the point is saved on-device
        // (bounded queue, offline.ts) and the newest flushes on
        // reconnect. Coordinates are never logged or persisted.
        if (isNetworkFailure(error)) queueLocationPoint(pin);
        return false;
      } finally {
        pingInFlightRef.current = false;
      }
    },
    [queueLocationPoint, refreshProfile],
  );

  // Reconnect flush (T10.09): send only the newest queued point,
  // once the streamer's minimum interval allows — the ping
  // endpoint keeps the current pin and gates history server-side,
  // so replaying a trail would only walk the pin backwards.
  const flushLocationQueue = useCallback(async (): Promise<void> => {
    if (locationQueueRef.current.points.length === 0 || pingInFlightRef.current) return;
    const mode = statusRef.current === 'busy' ? 'busy' : 'online';
    const decision = locationFlushDecision(
      locationQueueRef.current,
      Date.now(),
      streamerRef.current.lastSentAtMs,
      STREAM_RULES[mode].minIntervalMs,
    );
    if (decision.send === null) return;
    locationQueueRef.current = decision.queue;
    setSharing((previous) => ({ ...previous, queuedLocationCount: 0 }));
    const sent = await sendPing({
      latitude: decision.send.latitude,
      longitude: decision.send.longitude,
    });
    if (!sent && offlineRef.current) {
      // sendPing already re-queued the point on transport failure.
    }
  }, [sendPing]);

  const previousConnectivityRef = useRef(connectivityState.status);
  useEffect(() => {
    const previous = previousConnectivityRef.current;
    previousConnectivityRef.current = connectivityState.status;
    if (connectivityState.status === 'online' && previous !== 'online') {
      void flushLocationQueue();
    }
  }, [connectivityState.status, flushLocationQueue]);

  const streaming = approved && shouldStream(status, appState);

  // Cold start already online/busy: adopt GPS only if permission
  // was already granted — never prompt from a background effect.
  useEffect(() => {
    if (!streaming || sharingSourceRef.current !== 'unknown') return;
    let cancelled = false;
    void locationProvider.permissionStatus().then((permission) => {
      if (!cancelled && permission === 'granted' && sharingSourceRef.current === 'unknown') {
        setSharingSource('gps');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [streaming, locationProvider, setSharingSource]);

  useEffect(() => {
    if (!streaming) return;
    const mode = status === 'busy' ? 'busy' : 'online';
    let cancelled = false;
    const tick = async () => {
      if (cancelled || pingInFlightRef.current) return;
      const source = sharingSourceRef.current;
      if (source === 'gps') {
        const outcome = await locationProvider.currentPosition();
        if (cancelled) return;
        if (outcome.kind === 'available') {
          if (offlineRef.current) {
            // Declared offline: save the point, spend no request.
            queueLocationPoint({
              latitude: outcome.latitude,
              longitude: outcome.longitude,
            });
            return;
          }
          const decision = streamerOfferFix(
            streamerRef.current,
            { latitude: outcome.latitude, longitude: outcome.longitude },
            Date.now(),
            mode,
          );
          streamerRef.current = decision.state;
          if (decision.send !== null) await sendPing(decision.send);
        } else {
          setSharing((previous) => ({ ...previous, gpsProblem: true }));
          const decision = streamerTick(streamerRef.current, Date.now(), mode, 'gps');
          streamerRef.current = decision.state;
          if (decision.send !== null) await sendPing(decision.send);
        }
      } else if (source === 'manual') {
        if (offlineRef.current) {
          const pin = streamerRef.current.pending?.pin ?? streamerRef.current.lastSentPin;
          if (pin !== null) queueLocationPoint(pin);
          return;
        }
        const decision = streamerTick(streamerRef.current, Date.now(), mode, 'manual');
        streamerRef.current = decision.state;
        if (decision.send !== null) await sendPing(decision.send);
      }
      // unknown: the UI asks the rider to choose their area;
      // nothing is pinged from a guessed pin.
    };
    void tick();
    const timer = setInterval(() => void tick(), STREAM_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [streaming, status, locationProvider, queueLocationPoint, sendPing]);

  const noteOnlinePin = useCallback(
    (pin: Pin, source: 'gps' | 'manual') => {
      // The online call recorded this pin like a ping (T6.03);
      // it becomes the streamer's throttle baseline.
      streamerRef.current = streamerSent(createStreamerState(), pin, Date.now());
      setSharingSource(source);
      setSharing((previous) => ({ ...previous, lastPingAtMs: Date.now(), gpsProblem: false }));
    },
    [setSharingSource],
  );

  const updateManualPin = useCallback(
    async (pin: Pin): Promise<OpsActionResult> => {
      setSharingSource('manual');
      const sent = await sendPing(pin);
      return sent ? { ok: true } : { ok: false, error: new Error('ping failed') };
    },
    [sendPing, setSharingSource],
  );

  // ---- actions -------------------------------------------------------------------------

  const runAction = useCallback(
    async (key: string, work: () => Promise<void>): Promise<OpsActionResult> => {
      if (busyAction !== null) return { ok: false, error: new Error('busy') };
      // Accept/confirm/pickup/deliver/drop/failure are server
      // actions: declared offline blocks cleanly, nothing sent
      // (rendered as mobile.offlineActionBlocked, errors.ts).
      if (serverActionBlocked(offlineRef.current)) {
        return { ok: false, error: new Error('offline-action') };
      }
      setBusyAction(key);
      try {
        await work();
        return { ok: true };
      } catch (error) {
        return { ok: false, error };
      } finally {
        setBusyAction(null);
      }
    },
    [busyAction],
  );

  const afterAssignmentTaken = useCallback(async () => {
    setCompletion(null);
    knownOfferIdsRef.current = new Set();
    setOffers(idleResource());
    setAvailable(idleResource());
    // First-assignment push permission moment (T10.02): after the
    // job is secured, never against the offer countdown.
    void requestPushPermission('first-assignment').catch(() => undefined);
    await Promise.allSettled([loadCurrent(), refreshProfile()]);
  }, [loadCurrent, refreshProfile, requestPushPermission]);

  const acceptOffer = useCallback(
    (offerId: string) =>
      runAction(`accept:${offerId}`, async () => {
        try {
          await getApiClient().operations.acceptRiderAssignment({ path: { id: offerId } });
        } catch (error) {
          const mapping = mapOfferError(errorCode(error), errorParams(error));
          if (mapping.refreshList) {
            void loadOffers();
            void loadAvailable();
          }
          if (mapping.refreshProfile) void refreshProfile().catch(() => undefined);
          if (mapping.kind === 'expired') setNotice(tRef.current('mobile.riderOfferExpired'));
          throw error;
        }
        await afterAssignmentTaken();
      }),
    [runAction, loadOffers, loadAvailable, refreshProfile, afterAssignmentTaken],
  );

  const rejectOffer = useCallback(
    (offerId: string) =>
      runAction(`reject:${offerId}`, async () => {
        try {
          await getApiClient().operations.rejectRiderAssignment({ path: { id: offerId } });
        } catch (error) {
          const mapping = mapOfferError(errorCode(error), errorParams(error));
          if (mapping.refreshProfile) void refreshProfile().catch(() => undefined);
          if (mapping.kind !== 'expired' && mapping.kind !== 'taken') throw error;
          // Already gone: the recovery is the same re-read.
        }
        knownOfferIdsRef.current.delete(offerId);
        await Promise.allSettled([loadOffers(), loadAvailable()]);
      }),
    [runAction, loadOffers, loadAvailable, refreshProfile],
  );

  const claimOrder = useCallback(
    (orderId: string) =>
      runAction(`claim:${orderId}`, async () => {
        try {
          await getApiClient().operations.claimRiderAvailableOrder({ path: { orderId } });
        } catch (error) {
          const mapping = mapClaimError(errorCode(error), errorParams(error));
          if (mapping.refreshList) void loadAvailable();
          if (mapping.refreshProfile) void refreshProfile().catch(() => undefined);
          throw error;
        }
        await afterAssignmentTaken();
      }),
    [runAction, loadAvailable, refreshProfile, afterAssignmentTaken],
  );

  const applyCurrent = useCallback((order: RiderCurrentOrder) => {
    currentRef.current = order;
    setCurrent({ status: 'ready', data: order, error: null });
  }, []);

  const pickUp = useCallback(
    (orderId: string) =>
      runAction('pickup', async () => {
        try {
          applyCurrent(await getApiClient().operations.pickUpRiderOrder({ path: { id: orderId } }));
        } catch (error) {
          if (errorCode(error) === 'NOT_FOUND' || errorCode(error) === 'INVALID_ORDER_STATE') {
            void loadCurrent();
          }
          throw error;
        }
      }),
    [runAction, applyCurrent, loadCurrent],
  );

  const verifyCode = useCallback(
    (orderId: string, code: string) =>
      runAction('verify', async () => {
        if (offlineRef.current) {
          // Never queued, never auto-retried (offline.ts
          // never-queue): the code is checked only with a live
          // connection, so no lockout attempt is spent offline.
          // The UI maps this marker to riderCodeNeedsConnection.
          throw new Error('offline-verify');
        }
        try {
          // The code travels once, in this call only; it is never
          // stored in state, logged or persisted.
          applyCurrent(
            await getApiClient().operations.verifyRiderDeliveryCode({
              path: { id: orderId },
              body: { code },
            }),
          );
        } catch (error) {
          const mapping = mapCodeError(errorCode(error), errorParams(error));
          if (mapping.kind === 'invalid-state' || mapping.kind === 'gone') void loadCurrent();
          throw error;
        }
      }),
    [runAction, applyCurrent, loadCurrent],
  );

  const deliver = useCallback(
    (orderId: string) =>
      runAction('deliver', async () => {
        try {
          const result = await getApiClient().operations.deliverRiderOrder({
            path: { id: orderId },
          });
          expectedClearRef.current = true;
          currentRef.current = null;
          setCurrent({ status: 'ready', data: null, error: null });
          setCompletion(result);
          await Promise.allSettled([refreshProfile(), loadToday()]);
        } catch (error) {
          const mapping = mapCodeError(errorCode(error), errorParams(error));
          if (mapping.kind !== 'generic') void loadCurrent();
          throw error;
        }
      }),
    [runAction, refreshProfile, loadToday, loadCurrent],
  );

  const drop = useCallback(
    (orderId: string, reason: string | null) =>
      runAction('drop', async () => {
        try {
          await getApiClient().operations.dropRiderOrder({
            path: { id: orderId },
            body: reason === null ? {} : { reason },
          });
          expectedClearRef.current = true;
          currentRef.current = null;
          setCurrent({ status: 'ready', data: null, error: null });
          await Promise.allSettled([refreshProfile(), loadOffers(), loadAvailable()]);
        } catch (error) {
          if (errorCode(error) === 'NOT_FOUND' || errorCode(error) === 'INVALID_ORDER_STATE') {
            void loadCurrent();
          }
          throw error;
        }
      }),
    [runAction, refreshProfile, loadOffers, loadAvailable, loadCurrent],
  );

  const reportFailure = useCallback(
    (orderId: string, reason: string) =>
      runAction('failed', async () => {
        try {
          applyCurrent(
            await getApiClient().operations.reportRiderDeliveryFailure({
              path: { id: orderId },
              body: { reason },
            }),
          );
        } catch (error) {
          if (errorCode(error) === 'NOT_FOUND' || errorCode(error) === 'INVALID_ORDER_STATE') {
            void loadCurrent();
          }
          throw error;
        }
      }),
    [runAction, applyCurrent, loadCurrent],
  );

  const refreshOps = useCallback(async () => {
    const jobs: Promise<unknown>[] = [loadCurrent(), loadToday()];
    if (statusRef.current === 'online') jobs.push(loadOffers(), loadAvailable());
    await Promise.allSettled(jobs);
  }, [loadCurrent, loadToday, loadOffers, loadAvailable]);

  // Auto-refresh every ops surface when the link returns.
  const previousOpsConnectivityRef = useRef(connectivityState.status);
  useEffect(() => {
    const previous = previousOpsConnectivityRef.current;
    previousOpsConnectivityRef.current = connectivityState.status;
    if (shouldRefreshOnReconnect(previous, connectivityState.status)) void refreshOps();
  }, [connectivityState.status, refreshOps]);

  const value = useMemo<RiderOpsState>(
    () => ({
      offers,
      serverOffsetMs: offsetMs,
      available,
      current,
      today,
      completion,
      dismissCompletion: () => setCompletion(null),
      notice,
      dismissNotice: () => setNotice(null),
      sharing,
      busyAction,
      refreshOps,
      noteOnlinePin,
      updateManualPin,
      acceptOffer,
      rejectOffer,
      claimOrder,
      pickUp,
      verifyCode,
      deliver,
      drop,
      reportFailure,
    }),
    [
      offers,
      offsetMs,
      available,
      current,
      today,
      completion,
      notice,
      sharing,
      busyAction,
      refreshOps,
      noteOnlinePin,
      updateManualPin,
      acceptOffer,
      rejectOffer,
      claimOrder,
      pickUp,
      verifyCode,
      deliver,
      drop,
      reportFailure,
    ],
  );

  return <RiderOpsContext.Provider value={value}>{children}</RiderOpsContext.Provider>;
}
