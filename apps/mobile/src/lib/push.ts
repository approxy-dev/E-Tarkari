/**
 * Push-token registration (T10.02): the provider interface, the
 * deferred-permission state machine and the registration
 * coordinator, all pure of React Native so they are unit-testable
 * with fakes. The Expo-backed provider lives in
 * `expo-push-provider.ts`; the app provider wires the coordinator
 * to the typed client's `registerDevice` / `unregisterDevice`.
 *
 * Dependency reality (docs/phase10-notes.md §2): `expo-notifications`
 * is NOT installed and cannot be added in this environment (pnpm
 * install EPERM). The provider therefore reports `unavailable`
 * today and every flow degrades silently — critically, no token is
 * ever invented: the coordinator only calls `PUT /me/devices` with
 * a token a provider actually issued. The scripted smoke proves the
 * API half with a clearly-marked test token; the app half is proven
 * here against a fake provider.
 *
 * Permission timing (ROADMAP §12): never at install or login. The
 * prompt is asked after the first order (customer, T10.04) or first
 * assignment (rider, T10.07), or from an explicit settings toggle.
 * On login the app only registers when permission was already
 * granted in a previous session.
 */

/** The API's platform enum (`device_tokens.platform` CHECK, T2.16). */
export type DevicePlatform = 'ios' | 'android' | 'web';

/** Maps a React Native `Platform.OS` value to the API enum, or null. */
export function devicePlatformFor(os: string): DevicePlatform | null {
  return os === 'ios' || os === 'android' || os === 'web' ? os : null;
}

export type PushPermissionStatus = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export type PushUnavailableReason =
  'module-missing' | 'unsupported-platform' | 'not-a-device' | 'no-project-id' | 'provider-error';

export type PushTokenOutcome =
  | { kind: 'available'; token: string }
  | { kind: 'permission-not-granted'; status: PushPermissionStatus }
  | { kind: 'unavailable'; reason: PushUnavailableReason };

/**
 * Where push tokens come from. Implementations must never fabricate
 * a token: anything that is not a provider-issued token for this
 * installation is an `unavailable` / `permission-not-granted`
 * outcome, and the coordinator sends nothing.
 */
export interface PushTokenProvider {
  /** Current OS permission without prompting. */
  permissionStatus(): Promise<PushPermissionStatus>;
  /** Prompts the OS permission dialog; resolves with the result. */
  requestPermission(): Promise<PushPermissionStatus>;
  /**
   * The current token, but only when permission is already granted.
   * Never prompts — login-time sync depends on that.
   */
  currentToken(): Promise<PushTokenOutcome>;
  /**
   * Token rotation: the provider may issue a new token for the same
   * installation. Returns an unsubscribe function.
   */
  onTokenChange(listener: (token: string) => void): () => void;
}

/** A provider for builds without the notifications module. */
export class UnavailablePushTokenProvider implements PushTokenProvider {
  constructor(private readonly reason: PushUnavailableReason = 'module-missing') {}

  permissionStatus(): Promise<PushPermissionStatus> {
    return Promise.resolve('unavailable');
  }

  requestPermission(): Promise<PushPermissionStatus> {
    return Promise.resolve('unavailable');
  }

  currentToken(): Promise<PushTokenOutcome> {
    return Promise.resolve({ kind: 'unavailable', reason: this.reason });
  }

  onTokenChange(): () => void {
    return () => undefined;
  }
}

/**
 * Mirrors the API's token shape (T2.16): non-empty after trimming,
 * ≤4096 chars, no whitespace/control characters anywhere. A token
 * failing this is a provider error, not something to register — the
 * API would 422 it and the device would silently never be reached.
 */
export function isRegisterableToken(token: string): boolean {
  const trimmed = token.trim();
  if (trimmed.length === 0 || trimmed.length > 4096) return false;
  for (const char of trimmed) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || /\s/.test(char)) return false;
  }
  return true;
}

/**
 * The moments the app may ask for push permission. Deliberately no
 * 'install' or 'login' trigger: the type itself is the guard.
 * T10.04 calls with 'first-order', T10.07 with 'first-assignment';
 * 'settings' is the user tapping the notifications toggle.
 */
export type PushPromptTrigger = 'first-order' | 'first-assignment' | 'settings';

export type PushPromptState = 'not-asked' | 'asking' | 'granted' | 'denied' | 'unavailable';

export type PushPromptEvent =
  | { type: 'trigger'; trigger: PushPromptTrigger }
  | { type: 'permissionResolved'; status: PushPermissionStatus }
  | { type: 'sessionEnded' };

export interface PushPromptDecision {
  state: PushPromptState;
  /** True only for the transition that should open the OS dialog. */
  shouldPrompt: boolean;
}

/**
 * Deferred-ask state machine. The OS dialog opens at most once per
 * state episode: from `not-asked` on a trigger. A denial is final
 * for automatic triggers (the OS will not re-show the dialog
 * anyway); only an explicit settings tap may ask again, and even
 * then the OS may answer from its stored denial without a dialog.
 * `unavailable` (module missing / unsupported) never prompts.
 */
export function pushPromptReducer(
  state: PushPromptState,
  event: PushPromptEvent,
): PushPromptDecision {
  switch (event.type) {
    case 'trigger': {
      if (state === 'not-asked') return { state: 'asking', shouldPrompt: true };
      if (state === 'denied' && event.trigger === 'settings') {
        return { state: 'asking', shouldPrompt: true };
      }
      return { state, shouldPrompt: false };
    }
    case 'permissionResolved':
      switch (event.status) {
        case 'granted':
          return { state: 'granted', shouldPrompt: false };
        case 'denied':
          return { state: 'denied', shouldPrompt: false };
        case 'unavailable':
          return { state: 'unavailable', shouldPrompt: false };
        case 'undetermined':
          // Dialog dismissed without a choice: back to not-asked so a
          // later trigger may ask again.
          return { state: state === 'asking' ? 'not-asked' : state, shouldPrompt: false };
      }
      break;
    case 'sessionEnded':
      // Permission itself is per-installation, not per-user: a
      // granted/denied answer survives logout. Only a half-finished
      // ask resets.
      return { state: state === 'asking' ? 'not-asked' : state, shouldPrompt: false };
  }
}

/** The two device calls, as the typed client exposes them. */
export interface DeviceRegistrar {
  register(body: { pushToken: string; platform: DevicePlatform }): Promise<unknown>;
  unregister(body: { pushToken: string }): Promise<unknown>;
}

export type RegistrationOutcome =
  | { kind: 'registered'; token: string }
  | { kind: 'already-registered'; token: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'failed' };

/**
 * Keeps the server's device row in step with this installation for
 * the signed-in user: register on login (only when permission was
 * already granted), re-register on token rotation, unregister on
 * logout. Dedupe is keyed by user + token + platform, so a second
 * login as a different user on a shared phone re-registers (the API
 * reassigns the row) while repeat syncs for the same user are
 * no-ops. Every method resolves — push must never break auth.
 */
export class DeviceRegistrationCoordinator {
  private userId: string | null = null;
  private registered: { userId: string; token: string; platform: DevicePlatform } | null = null;
  private unsubscribeRotation: (() => void) | null = null;
  private promptState: PushPromptState = 'not-asked';

  constructor(
    private readonly provider: PushTokenProvider,
    private readonly registrar: DeviceRegistrar,
    private readonly platform: DevicePlatform | null,
  ) {}

  get pushPromptState(): PushPromptState {
    return this.promptState;
  }

  /** The token registered for the current user, for the logout body. */
  get registeredToken(): string | null {
    return this.registered !== null && this.registered.userId === this.userId
      ? this.registered.token
      : null;
  }

  /**
   * Login-time sync: registers only if permission was already
   * granted (the provider's `currentToken` never prompts). Also
   * arms the rotation listener for the session.
   */
  async syncOnLogin(userId: string): Promise<RegistrationOutcome> {
    this.userId = userId;
    this.armRotationListener();
    const status = await this.provider.permissionStatus().catch(() => 'unavailable' as const);
    this.promptState = pushPromptReducer(this.promptState, {
      type: 'permissionResolved',
      status,
    }).state;
    if (status !== 'granted') {
      return { kind: 'skipped', reason: `permission-${status}` };
    }
    return this.registerCurrentToken();
  }

  /**
   * The deferred ask, called by T10.04 (first order), T10.07 (first
   * assignment) and the settings toggle. Prompts only when the
   * state machine says so; on grant, registers immediately.
   */
  async promptAndRegister(trigger: PushPromptTrigger): Promise<RegistrationOutcome> {
    if (this.userId === null) return { kind: 'skipped', reason: 'signed-out' };
    const decision = pushPromptReducer(this.promptState, { type: 'trigger', trigger });
    this.promptState = decision.state;
    if (!decision.shouldPrompt) {
      return this.promptState === 'granted'
        ? this.registerCurrentToken()
        : { kind: 'skipped', reason: `prompt-${this.promptState}` };
    }
    const status = await this.provider.requestPermission().catch(() => 'unavailable' as const);
    this.promptState = pushPromptReducer(this.promptState, {
      type: 'permissionResolved',
      status,
    }).state;
    if (status !== 'granted') return { kind: 'skipped', reason: `permission-${status}` };
    return this.registerCurrentToken();
  }

  /**
   * Token rotation callback: register the new token first, then
   * best-effort delete the old row (the old token is already dead
   * provider-side; deleting first would leave no row if the PUT
   * failed).
   */
  async handleTokenRotation(token: string): Promise<RegistrationOutcome> {
    if (this.userId === null || this.platform === null) {
      return { kind: 'skipped', reason: 'signed-out' };
    }
    if (!isRegisterableToken(token)) return { kind: 'skipped', reason: 'token-shape' };
    const previous = this.registered;
    const outcome = await this.registerToken(token);
    if (outcome.kind === 'registered' && previous !== null && previous.token !== token) {
      await this.registrar.unregister({ pushToken: previous.token }).catch(() => undefined);
    }
    return outcome;
  }

  /**
   * Logout: delete this device's row while still authenticated.
   * Resolves always — a failure is recorded in the outcome and the
   * logout body's `pushToken` is the second chance (the API
   * unregisters it there). See `performSignOut` for ordering.
   */
  async unregisterForLogout(): Promise<{ attempted: boolean; ok: boolean }> {
    const token = this.registeredToken;
    if (token === null) return { attempted: false, ok: true };
    try {
      await this.registrar.unregister({ pushToken: token });
      this.registered = null;
      return { attempted: true, ok: true };
    } catch {
      return { attempted: true, ok: false };
    }
  }

  /** Session ended (logout or expiry): forget user-scoped state. */
  reset(): void {
    this.userId = null;
    this.registered = null;
    this.unsubscribeRotation?.();
    this.unsubscribeRotation = null;
    this.promptState = pushPromptReducer(this.promptState, { type: 'sessionEnded' }).state;
  }

  private armRotationListener(): void {
    if (this.unsubscribeRotation !== null) return;
    try {
      this.unsubscribeRotation = this.provider.onTokenChange((token) => {
        void this.handleTokenRotation(token);
      });
    } catch {
      this.unsubscribeRotation = null;
    }
  }

  private async registerCurrentToken(): Promise<RegistrationOutcome> {
    const outcome = await this.provider
      .currentToken()
      .catch((): PushTokenOutcome => ({ kind: 'unavailable', reason: 'provider-error' }));
    if (outcome.kind !== 'available') {
      return {
        kind: 'skipped',
        reason: outcome.kind === 'unavailable' ? outcome.reason : `permission-${outcome.status}`,
      };
    }
    return this.registerToken(outcome.token);
  }

  private async registerToken(token: string): Promise<RegistrationOutcome> {
    if (this.userId === null) return { kind: 'skipped', reason: 'signed-out' };
    if (this.platform === null) return { kind: 'skipped', reason: 'unsupported-platform' };
    if (!isRegisterableToken(token)) return { kind: 'skipped', reason: 'token-shape' };
    const trimmed = token.trim();
    if (
      this.registered !== null &&
      this.registered.userId === this.userId &&
      this.registered.token === trimmed &&
      this.registered.platform === this.platform
    ) {
      return { kind: 'already-registered', token: trimmed };
    }
    try {
      await this.registrar.register({ pushToken: trimmed, platform: this.platform });
    } catch {
      // Silent degrade: the next login/rotation retries. The token
      // is never logged.
      return { kind: 'failed' };
    }
    this.registered = { userId: this.userId, token: trimmed, platform: this.platform };
    return { kind: 'registered', token: trimmed };
  }
}
