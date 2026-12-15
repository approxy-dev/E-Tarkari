import { NotificationTapGate, parsePushTap, type PushTap } from './account';
import {
  isRegisterableToken,
  type DevicePlatform,
  type PushPermissionStatus,
  type PushTokenOutcome,
  type PushTokenProvider,
} from './push';

/**
 * The real push provider, over `expo-notifications` (T10.02).
 *
 * `expo-notifications` is installed and configured (app.json
 * plugin). The module is still loaded with a guarded `require`
 * inside try/catch so a runtime without the native module (web,
 * Expo Go limits) reports `unavailable` instead of crashing at
 * import, and no token is ever invented.
 *
 * The module surface is declared locally ({@link
 * NotificationsModuleLike}) rather than imported; these shapes are
 * the subset of its real API this file uses.
 */

export interface NotificationPermissionsLike {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
}

export interface NotificationsModuleLike {
  getPermissionsAsync(): Promise<NotificationPermissionsLike>;
  requestPermissionsAsync(): Promise<NotificationPermissionsLike>;
  getExpoPushTokenAsync(options: { projectId: string }): Promise<{ data: string }>;
  addPushTokenListener(listener: (token: { data: string }) => void): { remove(): void };
  setNotificationChannelAsync(
    channelId: string,
    channel: { name: string; importance: number },
  ): Promise<unknown>;
  AndroidImportance?: { MAX: number };
  /**
   * Push-tap surface (T10.05), optional in this local shape so a
   * module without it still registers tokens; the real package
   * ships both. Responses are `unknown` here and parsed by
   * `parsePushTap` (account.ts) — never trusted structurally.
   */
  addNotificationResponseReceivedListener?(listener: (response: unknown) => void): {
    remove(): void;
  };
  getLastNotificationResponseAsync?(): Promise<unknown>;
}

declare const require: (id: string) => unknown;

/**
 * Loads `expo-notifications` when present, null when this runtime
 * lacks it or its shape is not what this provider uses.
 */
export function loadExpoNotificationsModule(): NotificationsModuleLike | null {
  try {
    // Optional dependency by design — see the file header. A static
    // import would break the bundle until the package is installed.
    const loaded = require('expo-notifications') as Partial<NotificationsModuleLike> | null;
    if (
      loaded === null ||
      typeof loaded.getPermissionsAsync !== 'function' ||
      typeof loaded.requestPermissionsAsync !== 'function' ||
      typeof loaded.getExpoPushTokenAsync !== 'function' ||
      typeof loaded.addPushTokenListener !== 'function'
    ) {
      return null;
    }
    return loaded as NotificationsModuleLike;
  } catch {
    return null;
  }
}

/**
 * `expo-device`'s `Device.isDevice` behind the same guarded
 * require: true/false on a real runtime, null when the module is
 * unavailable (web) so token fetch is still attempted.
 */
export function loadIsDevice(): boolean | null {
  try {
    const loaded = require('expo-device') as { isDevice?: unknown } | null;
    return typeof loaded?.isDevice === 'boolean' ? loaded.isDevice : null;
  } catch {
    return null;
  }
}

export interface ExpoPushProviderDeps {
  /** Null when this runtime lacks the native module. */
  notifications: NotificationsModuleLike | null;
  platform: DevicePlatform | null;
  /**
   * EAS project id (`extra.eas.projectId` / `Constants.easConfig`),
   * required by `getExpoPushTokenAsync`. Null until EAS is set up
   * (T11.06) — reported as `no-project-id`, never guessed.
   */
  projectId: string | null;
  /**
   * Physical device or not (`expo-device`'s `Device.isDevice`, via
   * {@link loadIsDevice}). Null means unknown: token fetch is
   * attempted and a simulator failure surfaces as `provider-error`.
   */
  isDevice: boolean | null;
}

export class ExpoPushTokenProvider implements PushTokenProvider {
  constructor(private readonly deps: ExpoPushProviderDeps) {}

  async permissionStatus(): Promise<PushPermissionStatus> {
    if (this.deps.notifications === null || this.deps.platform === 'web') return 'unavailable';
    try {
      const permissions = await this.deps.notifications.getPermissionsAsync();
      return permissions.status;
    } catch {
      return 'unavailable';
    }
  }

  async requestPermission(): Promise<PushPermissionStatus> {
    if (this.deps.notifications === null || this.deps.platform === 'web') return 'unavailable';
    try {
      await this.ensureAndroidChannel();
      const permissions = await this.deps.notifications.requestPermissionsAsync();
      return permissions.status;
    } catch {
      return 'unavailable';
    }
  }

  async currentToken(): Promise<PushTokenOutcome> {
    const { notifications, platform, projectId, isDevice } = this.deps;
    if (notifications === null) return { kind: 'unavailable', reason: 'module-missing' };
    if (platform === null || platform === 'web') {
      // Web push needs a service worker + VAPID setup this app does
      // not have; the API's `web` platform is for that future path.
      return { kind: 'unavailable', reason: 'unsupported-platform' };
    }
    if (isDevice === false) return { kind: 'unavailable', reason: 'not-a-device' };
    if (projectId === null || projectId === '') {
      return { kind: 'unavailable', reason: 'no-project-id' };
    }
    const status = await this.permissionStatus();
    if (status !== 'granted') return { kind: 'permission-not-granted', status };
    try {
      await this.ensureAndroidChannel();
      const token = await notifications.getExpoPushTokenAsync({ projectId });
      if (!isRegisterableToken(token.data)) {
        return { kind: 'unavailable', reason: 'provider-error' };
      }
      return { kind: 'available', token: token.data.trim() };
    } catch {
      return { kind: 'unavailable', reason: 'provider-error' };
    }
  }

  onTokenChange(listener: (token: string) => void): () => void {
    if (this.deps.notifications === null) return () => undefined;
    try {
      const subscription = this.deps.notifications.addPushTokenListener((token) => {
        if (isRegisterableToken(token.data)) listener(token.data.trim());
      });
      return () => subscription.remove();
    } catch {
      return () => undefined;
    }
  }

  /**
   * Android requires a notification channel for anything to display
   * (and the runtime permission is tied to it on Android 13+).
   * Best-effort: a channel failure must not block token fetch.
   */
  private async ensureAndroidChannel(): Promise<void> {
    const { notifications, platform } = this.deps;
    if (notifications === null || platform !== 'android') return;
    try {
      await notifications.setNotificationChannelAsync('default', {
        name: 'E-Tarkari',
        importance: notifications.AndroidImportance?.MAX ?? 5,
      });
    } catch {
      // Display concern only; registration proceeds.
    }
  }
}

/**
 * Push-tap subscription (T10.05): the response listener for taps
 * while the app runs, plus the cold-start last response for the
 * tap that launched it. Both feed the same `onTap` with the
 * parsed `data` record; `NotificationTapGate` dedupes the
 * overlap (the launch response can arrive through both paths, and
 * handling it twice would push the target screen twice).
 *
 * Behind the same guarded-require seam as token registration:
 * with the package absent this is a no-op subscription and no tap
 * is ever invented. The caller owns routing (`notificationRoute`,
 * account.ts) and must hold the tap until a session exists — a
 * cold start may land on login while the stored session restores,
 * and the tap's destination applies after sign-in.
 */
export function subscribeNotificationTaps(
  notifications: NotificationsModuleLike | null,
  onTap: (tap: PushTap) => void,
  gate: NotificationTapGate = new NotificationTapGate(),
): () => void {
  if (notifications === null) return () => undefined;
  let active = true;
  const handle = (response: unknown) => {
    if (!active) return;
    const tap = parsePushTap(response);
    if (tap === null || !gate.claim(tap.identifier)) return;
    onTap(tap);
  };

  let subscription: { remove(): void } | null = null;
  try {
    subscription = notifications.addNotificationResponseReceivedListener?.(handle) ?? null;
  } catch {
    subscription = null;
  }

  // Cold start: the response that launched the app, if any. A
  // failure here must never break startup.
  try {
    void notifications
      .getLastNotificationResponseAsync?.()
      .then((response) => {
        if (response !== null && response !== undefined) handle(response);
      })
      .catch(() => undefined);
  } catch {
    // Synchronous throw from a partial module: listener still armed.
  }

  return () => {
    active = false;
    subscription?.remove();
  };
}
