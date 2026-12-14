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
 * The package is NOT installed yet and cannot be added in this
 * environment (pnpm install EPERM; exact versions and config in
 * docs/phase10-notes.md §2). The module is therefore loaded with a
 * guarded `require` inside try/catch: Metro treats a require in a
 * try block as an optional dependency and bundles a throwing stub
 * when the package is absent (verified with `expo export
 * --platform web`), so the bundle works today and the same code
 * path activates unchanged the day the package lands. Until then
 * every call reports `unavailable` and no token is ever invented.
 *
 * The module surface is declared locally ({@link
 * NotificationsModuleLike}) rather than imported, so typecheck does
 * not depend on the missing package; when it lands, these shapes
 * are the subset of its real API this file uses.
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
}

declare const require: (id: string) => unknown;

/**
 * Loads `expo-notifications` when present, null when the package is
 * absent (today) or its shape is not what this provider uses.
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

export interface ExpoPushProviderDeps {
  /** Null when the package is not installed. */
  notifications: NotificationsModuleLike | null;
  platform: DevicePlatform | null;
  /**
   * EAS project id (`extra.eas.projectId` / `Constants.easConfig`),
   * required by `getExpoPushTokenAsync`. Null until EAS is set up
   * (T11.06) — reported as `no-project-id`, never guessed.
   */
  projectId: string | null;
  /**
   * Physical device or not (`expo-device`'s `Device.isDevice`, also
   * not installed). Null means unknown: token fetch is attempted
   * and a simulator failure surfaces as `provider-error`.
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
