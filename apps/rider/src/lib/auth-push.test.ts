import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  authErrorAction,
  buildOtpRequestBody,
  buildOtpVerifyBody,
  deviceInfoString,
  initialLoginFlow,
  loginFlowReducer,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  performSignOut,
  sanitizeCodeInput,
  signupRoleMismatch,
} from './auth-flow';
import type { RenderedApiError } from './errors';
import {
  ExpoPushTokenProvider,
  loadExpoNotificationsModule,
  type NotificationsModuleLike,
} from './expo-push-provider';
import {
  DeviceRegistrationCoordinator,
  UnavailablePushTokenProvider,
  devicePlatformFor,
  isRegisterableToken,
  pushPromptReducer,
  type DeviceRegistrar,
  type PushPermissionStatus,
  type PushTokenOutcome,
  type PushTokenProvider,
} from './push';

/**
 * T10.02 logic, tested without a device: phone/OTP validation
 * mirroring the API, the login flow + error mapping, the deferred
 * push-permission state machine, and the registration coordinator
 * (dedupe, rotation, logout ordering) against fake providers. No
 * fake token ever reaches a registrar: unavailable/denied paths
 * assert zero registrar calls.
 */

describe('phone input normalization', () => {
  it('accepts every Nepali mobile spelling the API accepts', () => {
    for (const spelling of [
      '9812345678',
      '09812345678',
      '+9779812345678',
      '+977 981-234-5678',
      '9779812345678',
      '(098) 1234-5678',
    ]) {
      expect(normalizePhoneInput(spelling)).toBe('+9779812345678');
    }
  });

  it('accepts Devanagari digits (the API speaks ASCII; the app converts)', () => {
    expect(normalizePhoneInput('९८१२३४५६७८')).toBe('+9779812345678');
    expect(normalizePhoneInput('+९७७ ९८१२३४५६७८')).toBe('+9779812345678');
  });

  it('rejects landlines, short numbers and junk', () => {
    expect(normalizePhoneInput('014123456')).toBeNull();
    expect(normalizePhoneInput('981234567')).toBeNull();
    expect(normalizePhoneInput('98123456789')).toBeNull();
    expect(normalizePhoneInput('')).toBeNull();
    expect(normalizePhoneInput('phone')).toBeNull();
  });
});

describe('OTP code input', () => {
  it('sanitizes Devanagari digits, spaces and paste junk to 6 digits', () => {
    expect(sanitizeCodeInput('१२३४५६')).toBe('123456');
    expect(sanitizeCodeInput('123 456')).toBe('123456');
    expect(sanitizeCodeInput('code: 1234567')).toBe('123456');
    expect(sanitizeCodeInput('१२३')).toBe('123');
  });

  it('normalizeCodeInput requires exactly six digits', () => {
    expect(normalizeCodeInput('123456')).toBe('123456');
    expect(normalizeCodeInput('१२३४५६')).toBe('123456');
    expect(normalizeCodeInput('12345')).toBeNull();
    expect(normalizeCodeInput('')).toBeNull();
  });
});

describe('email input validation (login and register)', () => {
  it('accepts and normalizes an email', () => {
    expect(normalizeEmailInput('  Ram@Example.COM ')).toBe('ram@example.com');
  });

  it('rejects junk, phone numbers and half-typed emails before sending', () => {
    for (const junk of ['', '   ', 'ram@', 'ram@example', '9812345678', 'hello']) {
      expect(normalizeEmailInput(junk)).toBeNull();
    }
  });
});

describe('OTP request/verify bodies carry the email contract', () => {
  it('request body is email + channel email + purpose + language, nothing else', () => {
    expect(
      buildOtpRequestBody({ email: 'ram@example.com', purpose: 'login', language: 'ne' }),
    ).toEqual({ email: 'ram@example.com', channel: 'email', purpose: 'login', language: 'ne' });
    expect(
      buildOtpRequestBody({ email: 'ram@example.com', purpose: 'signup', language: 'en' }),
    ).toEqual({ email: 'ram@example.com', channel: 'email', purpose: 'signup', language: 'en' });
  });

  it('signup verify adds phone + role + preferredLanguage; login verify is email + code only', () => {
    const deviceInfo = 'android · E-Tarkari 1.0.0 · ne';
    expect(
      buildOtpVerifyBody({
        purpose: 'signup',
        email: 'ram@example.com',
        phone: '+9779812345678',
        code: '123456',
        role: 'rider',
        preferredLanguage: 'ne',
        deviceInfo,
      }),
    ).toEqual({
      email: 'ram@example.com',
      phone: '+9779812345678',
      channel: 'email',
      purpose: 'signup',
      code: '123456',
      role: 'rider',
      preferredLanguage: 'ne',
      deviceInfo,
    });
    expect(
      buildOtpVerifyBody({
        purpose: 'login',
        email: 'ram@example.com',
        code: '123456',
        deviceInfo,
      }),
    ).toEqual({
      email: 'ram@example.com',
      channel: 'email',
      purpose: 'login',
      code: '123456',
      deviceInfo,
    });
  });
});

describe('deviceInfo string', () => {
  it('carries truthful platform/version/locale within 255 chars', () => {
    expect(deviceInfoString({ platform: 'android', appVersion: '1.0.0', locale: 'ne' })).toBe(
      'android · E-Tarkari 1.0.0 · ne',
    );
    expect(
      deviceInfoString({ platform: 'x'.repeat(300), appVersion: '1.0.0', locale: 'en' }).length,
    ).toBe(255);
  });
});

describe('login flow reducer', () => {
  it('starts on the details step and changeDetails returns to it', () => {
    expect(initialLoginFlow.step).toBe('details');
    const onCode = loginFlowReducer(initialLoginFlow, {
      type: 'codeSent',
      resendAfterSeconds: 60,
    });
    expect(onCode.step).toBe('code');
    expect(loginFlowReducer(onCode, { type: 'changeDetails' })).toEqual(initialLoginFlow);
  });

  it('resend countdown ticks down to zero and stays there', () => {
    let state = loginFlowReducer(initialLoginFlow, { type: 'codeSent', resendAfterSeconds: 2 });
    state = loginFlowReducer(state, { type: 'verifyFailed' });
    expect(state.busy).toBe(false);
    state = loginFlowReducer(state, { type: 'tick' });
    state = loginFlowReducer(state, { type: 'tick' });
    state = loginFlowReducer(state, { type: 'tick' });
    expect(state.resendInSeconds).toBe(0);
  });

  it('rate-limit retry-after extends the resend countdown, never shrinks it', () => {
    let state = loginFlowReducer(initialLoginFlow, { type: 'codeSent', resendAfterSeconds: 60 });
    state = loginFlowReducer(state, {
      type: 'verifyFailed',
      retryAfterSeconds: 30,
    });
    expect(state.resendInSeconds).toBe(60);
    state = loginFlowReducer(state, {
      type: 'requestFailed',
      retryAfterSeconds: 120,
    });
    expect(state.resendInSeconds).toBe(120);
  });
});

function rendered(code: RenderedApiError['code']): RenderedApiError {
  return {
    code,
    message: code,
    status: null,
    kind: 'unknown',
    retryable: false,
    retryAfterSeconds: null,
    requestId: null,
    fields: [],
  };
}

describe('auth error actions', () => {
  it('OTP_INVALID clears the code and stays on the code step', () => {
    expect(authErrorAction(rendered('OTP_INVALID'))).toEqual({
      clearCode: true,
      goToDetailsStep: false,
    });
  });

  it('lockout/rate-limit clears; suspension returns to the details step', () => {
    expect(authErrorAction(rendered('OTP_LOCKED')).clearCode).toBe(true);
    expect(authErrorAction(rendered('RATE_LIMITED')).clearCode).toBe(true);
    expect(authErrorAction(rendered('ACCOUNT_SUSPENDED'))).toEqual({
      clearCode: true,
      goToDetailsStep: true,
    });
    expect(authErrorAction(rendered('INTERNAL_ERROR')).clearCode).toBe(false);
  });

  it('signup role mismatch is detected against the account role', () => {
    expect(signupRoleMismatch('rider', 'customer')).toBe(true);
    expect(signupRoleMismatch('rider', 'rider')).toBe(false);
    expect(signupRoleMismatch('customer', 'store_owner')).toBe(true);
  });
});

describe('performSignOut ordering', () => {
  it('unregisters before revoking, and always ends the local session', async () => {
    const order: string[] = [];
    await performSignOut({
      unregisterDevice: async () => {
        order.push('unregister');
      },
      logout: async () => {
        order.push('logout');
      },
      endLocalSession: async () => {
        order.push('local');
      },
    });
    expect(order).toEqual(['unregister', 'logout', 'local']);
  });

  it('a failed unregister or logout never blocks sign-out', async () => {
    const order: string[] = [];
    await performSignOut({
      unregisterDevice: async () => {
        order.push('unregister');
        throw new Error('offline');
      },
      logout: async () => {
        order.push('logout');
        throw new Error('offline');
      },
      endLocalSession: async () => {
        order.push('local');
      },
    });
    expect(order).toEqual(['unregister', 'logout', 'local']);
  });
});

describe('push permission state machine (deferred ask)', () => {
  it('prompts once from not-asked on a trigger, never again while asking/granted', () => {
    expect(pushPromptReducer('not-asked', { type: 'trigger', trigger: 'first-order' })).toEqual({
      state: 'asking',
      shouldPrompt: true,
    });
    expect(
      pushPromptReducer('asking', { type: 'trigger', trigger: 'first-order' }).shouldPrompt,
    ).toBe(false);
    expect(
      pushPromptReducer('granted', { type: 'trigger', trigger: 'settings' }).shouldPrompt,
    ).toBe(false);
    expect(
      pushPromptReducer('unavailable', { type: 'trigger', trigger: 'settings' }).shouldPrompt,
    ).toBe(false);
  });

  it('a denial is final for automatic triggers; only settings may re-ask', () => {
    expect(
      pushPromptReducer('denied', { type: 'trigger', trigger: 'first-assignment' }).shouldPrompt,
    ).toBe(false);
    expect(pushPromptReducer('denied', { type: 'trigger', trigger: 'settings' })).toEqual({
      state: 'asking',
      shouldPrompt: true,
    });
  });

  it('resolutions land in their states; dismissal returns to not-asked', () => {
    expect(
      pushPromptReducer('asking', { type: 'permissionResolved', status: 'granted' }).state,
    ).toBe('granted');
    expect(
      pushPromptReducer('asking', { type: 'permissionResolved', status: 'denied' }).state,
    ).toBe('denied');
    expect(
      pushPromptReducer('asking', { type: 'permissionResolved', status: 'unavailable' }).state,
    ).toBe('unavailable');
    expect(
      pushPromptReducer('asking', { type: 'permissionResolved', status: 'undetermined' }).state,
    ).toBe('not-asked');
  });

  it('session end keeps the per-installation answer, resets a half-finished ask', () => {
    expect(pushPromptReducer('granted', { type: 'sessionEnded' }).state).toBe('granted');
    expect(pushPromptReducer('denied', { type: 'sessionEnded' }).state).toBe('denied');
    expect(pushPromptReducer('asking', { type: 'sessionEnded' }).state).toBe('not-asked');
  });
});

describe('platform + token shape mirror the API', () => {
  it('maps only ios/android/web', () => {
    expect(devicePlatformFor('ios')).toBe('ios');
    expect(devicePlatformFor('android')).toBe('android');
    expect(devicePlatformFor('web')).toBe('web');
    expect(devicePlatformFor('windows')).toBeNull();
  });

  it('rejects empty, whitespace-bearing and over-long tokens', () => {
    expect(isRegisterableToken('ExponentPushToken[abc123]')).toBe(true);
    expect(isRegisterableToken('')).toBe(false);
    expect(isRegisterableToken('  ')).toBe(false);
    expect(isRegisterableToken('has space')).toBe(false);
    expect(isRegisterableToken('x'.repeat(4097))).toBe(false);
  });
});

class FakeProvider implements PushTokenProvider {
  status: PushPermissionStatus = 'undetermined';
  token: string | null = null;
  requestResult: PushPermissionStatus = 'granted';
  prompts = 0;
  private listeners = new Set<(token: string) => void>();

  permissionStatus(): Promise<PushPermissionStatus> {
    return Promise.resolve(this.status);
  }
  requestPermission(): Promise<PushPermissionStatus> {
    this.prompts += 1;
    this.status = this.requestResult;
    return Promise.resolve(this.requestResult);
  }
  currentToken(): Promise<PushTokenOutcome> {
    if (this.status !== 'granted') {
      return Promise.resolve({ kind: 'permission-not-granted', status: this.status });
    }
    return Promise.resolve(
      this.token === null
        ? { kind: 'unavailable', reason: 'provider-error' }
        : { kind: 'available', token: this.token },
    );
  }
  onTokenChange(listener: (token: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  rotate(token: string): void {
    this.token = token;
    for (const listener of this.listeners) listener(token);
  }
}

function fakeRegistrar() {
  const calls: string[] = [];
  const registrar: DeviceRegistrar = {
    register: vi.fn(async (body) => {
      calls.push(`PUT ${body.platform} ${body.pushToken}`);
      return { platform: body.platform, lastSeenAt: 'now' };
    }),
    unregister: vi.fn(async (body) => {
      calls.push(`DELETE ${body.pushToken}`);
    }),
  };
  return { registrar, calls };
}

describe('device registration coordinator', () => {
  it('login sync registers only when permission was already granted (no prompt)', async () => {
    const provider = new FakeProvider();
    provider.token = 'ExponentPushToken[aaa]';
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'android');

    // Undetermined at login: no prompt, no registration.
    expect(await coordinator.syncOnLogin('user-1')).toEqual({
      kind: 'skipped',
      reason: 'permission-undetermined',
    });
    expect(provider.prompts).toBe(0);
    expect(calls).toEqual([]);

    provider.status = 'granted';
    expect(await coordinator.syncOnLogin('user-1')).toEqual({
      kind: 'registered',
      token: 'ExponentPushToken[aaa]',
    });
    expect(calls).toEqual(['PUT android ExponentPushToken[aaa]']);
    expect(provider.prompts).toBe(0);
  });

  it('dedupes repeat syncs for the same user+token, re-registers for a new user', async () => {
    const provider = new FakeProvider();
    provider.status = 'granted';
    provider.token = 'ExponentPushToken[aaa]';
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'android');

    await coordinator.syncOnLogin('user-1');
    expect((await coordinator.syncOnLogin('user-1')).kind).toBe('already-registered');
    expect(calls).toHaveLength(1);

    // Shared phone, different account: the row must be reassigned.
    coordinator.reset();
    expect((await coordinator.syncOnLogin('user-2')).kind).toBe('registered');
    expect(calls).toHaveLength(2);
  });

  it('deferred ask prompts on trigger, registers on grant, stays silent on denial', async () => {
    const provider = new FakeProvider();
    provider.token = 'ExponentPushToken[bbb]';
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'ios');
    await coordinator.syncOnLogin('user-1');

    expect((await coordinator.promptAndRegister('first-order')).kind).toBe('registered');
    expect(provider.prompts).toBe(1);
    expect(coordinator.pushPromptState).toBe('granted');
    expect(calls).toEqual(['PUT ios ExponentPushToken[bbb]']);

    // Already granted: later triggers never re-prompt.
    await coordinator.promptAndRegister('first-order');
    expect(provider.prompts).toBe(1);

    const denied = new FakeProvider();
    denied.requestResult = 'denied';
    denied.token = 'ExponentPushToken[ccc]';
    const deniedReg = fakeRegistrar();
    const deniedCoordinator = new DeviceRegistrationCoordinator(denied, deniedReg.registrar, 'ios');
    await deniedCoordinator.syncOnLogin('user-1');
    expect((await deniedCoordinator.promptAndRegister('first-assignment')).kind).toBe('skipped');
    expect(deniedCoordinator.pushPromptState).toBe('denied');
    expect(deniedReg.calls).toEqual([]);
    // Automatic triggers do not re-ask after denial.
    await deniedCoordinator.promptAndRegister('first-assignment');
    expect(denied.prompts).toBe(1);
  });

  it('rotation registers the new token, then deletes the old row', async () => {
    const provider = new FakeProvider();
    provider.status = 'granted';
    provider.token = 'ExponentPushToken[old]';
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'android');
    await coordinator.syncOnLogin('user-1');

    provider.rotate('ExponentPushToken[new]');
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls).toEqual([
      'PUT android ExponentPushToken[old]',
      'PUT android ExponentPushToken[new]',
      'DELETE ExponentPushToken[old]',
    ]);
    expect(coordinator.registeredToken).toBe('ExponentPushToken[new]');
  });

  it('logout unregisters the registered token and tolerates failure', async () => {
    const provider = new FakeProvider();
    provider.status = 'granted';
    provider.token = 'ExponentPushToken[aaa]';
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'android');
    await coordinator.syncOnLogin('user-1');

    expect(await coordinator.unregisterForLogout()).toEqual({ attempted: true, ok: true });
    expect(calls).toEqual(['PUT android ExponentPushToken[aaa]', 'DELETE ExponentPushToken[aaa]']);
    expect(coordinator.registeredToken).toBeNull();

    // Failure: reported, not thrown — logout proceeds regardless.
    await coordinator.syncOnLogin('user-1');
    vi.mocked(registrar.unregister).mockRejectedValueOnce(new Error('offline'));
    expect(await coordinator.unregisterForLogout()).toEqual({ attempted: true, ok: false });
  });

  it('unavailable provider never registers a token (no fakes, ever)', async () => {
    const { registrar, calls } = fakeRegistrar();
    const coordinator = new DeviceRegistrationCoordinator(
      new UnavailablePushTokenProvider(),
      registrar,
      'android',
    );
    expect((await coordinator.syncOnLogin('user-1')).kind).toBe('skipped');
    expect(coordinator.pushPromptState).toBe('unavailable');
    expect((await coordinator.promptAndRegister('first-order')).kind).toBe('skipped');
    expect(await coordinator.unregisterForLogout()).toEqual({ attempted: false, ok: true });
    expect(calls).toEqual([]);
  });

  it('a registrar failure is silent and the next sync retries', async () => {
    const provider = new FakeProvider();
    provider.status = 'granted';
    provider.token = 'ExponentPushToken[aaa]';
    const { registrar } = fakeRegistrar();
    vi.mocked(registrar.register).mockRejectedValueOnce(new Error('500'));
    const coordinator = new DeviceRegistrationCoordinator(provider, registrar, 'android');
    expect((await coordinator.syncOnLogin('user-1')).kind).toBe('failed');
    expect(coordinator.registeredToken).toBeNull();
    expect((await coordinator.syncOnLogin('user-1')).kind).toBe('registered');
  });
});

function fakeNotificationsModule(
  overrides: Partial<NotificationsModuleLike> = {},
): NotificationsModuleLike {
  return {
    getPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
    requestPermissionsAsync: async () => ({ status: 'granted', canAskAgain: true }),
    getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[real]' }),
    addPushTokenListener: () => ({ remove: () => undefined }),
    setNotificationChannelAsync: async () => null,
    AndroidImportance: { MAX: 5 },
    ...overrides,
  };
}

describe('expo push provider (fake module; package not installed)', () => {
  it('the guarded loader returns null while expo-notifications is absent', () => {
    expect(loadExpoNotificationsModule()).toBeNull();
  });

  it('missing module reports unavailable everywhere, never a token', async () => {
    const provider = new ExpoPushTokenProvider({
      notifications: null,
      platform: 'android',
      projectId: 'proj',
      isDevice: true,
    });
    expect(await provider.permissionStatus()).toBe('unavailable');
    expect(await provider.requestPermission()).toBe('unavailable');
    expect(await provider.currentToken()).toEqual({
      kind: 'unavailable',
      reason: 'module-missing',
    });
  });

  it('granted permission + project id yields the provider token, channel set on Android', async () => {
    const channels: string[] = [];
    const provider = new ExpoPushTokenProvider({
      notifications: fakeNotificationsModule({
        setNotificationChannelAsync: async (id) => {
          channels.push(id);
          return null;
        },
      }),
      platform: 'android',
      projectId: 'proj-123',
      isDevice: true,
    });
    expect(await provider.currentToken()).toEqual({
      kind: 'available',
      token: 'ExponentPushToken[real]',
    });
    expect(channels).toEqual(['default']);
  });

  it('no project id / simulator / web are honest unavailable reasons', async () => {
    const base = { notifications: fakeNotificationsModule(), isDevice: true };
    expect(
      await new ExpoPushTokenProvider({
        ...base,
        platform: 'android',
        projectId: null,
      }).currentToken(),
    ).toEqual({ kind: 'unavailable', reason: 'no-project-id' });
    expect(
      await new ExpoPushTokenProvider({
        ...base,
        platform: 'ios',
        projectId: 'p',
        isDevice: false,
      }).currentToken(),
    ).toEqual({ kind: 'unavailable', reason: 'not-a-device' });
    expect(
      await new ExpoPushTokenProvider({ ...base, platform: 'web', projectId: 'p' }).currentToken(),
    ).toEqual({ kind: 'unavailable', reason: 'unsupported-platform' });
  });

  it('ungranted permission never fetches a token; malformed tokens are provider errors', async () => {
    const fetchToken = vi.fn(async () => ({ data: 'ExponentPushToken[real]' }));
    const denied = new ExpoPushTokenProvider({
      notifications: fakeNotificationsModule({
        getPermissionsAsync: async () => ({ status: 'denied', canAskAgain: false }),
        getExpoPushTokenAsync: fetchToken,
      }),
      platform: 'android',
      projectId: 'p',
      isDevice: true,
    });
    expect(await denied.currentToken()).toEqual({
      kind: 'permission-not-granted',
      status: 'denied',
    });
    expect(fetchToken).not.toHaveBeenCalled();

    const malformed = new ExpoPushTokenProvider({
      notifications: fakeNotificationsModule({
        getExpoPushTokenAsync: async () => ({ data: 'not a token' }),
      }),
      platform: 'android',
      projectId: 'p',
      isDevice: true,
    });
    expect(await malformed.currentToken()).toEqual({
      kind: 'unavailable',
      reason: 'provider-error',
    });
  });

  it('rotation listener forwards only registerable tokens and unsubscribes', () => {
    const captured: { listener: ((token: { data: string }) => void) | null } = { listener: null };
    const remove = vi.fn();
    const provider = new ExpoPushTokenProvider({
      notifications: fakeNotificationsModule({
        addPushTokenListener: (cb) => {
          captured.listener = cb;
          return { remove };
        },
      }),
      platform: 'android',
      projectId: 'p',
      isDevice: true,
    });
    const seen: string[] = [];
    const unsubscribe = provider.onTokenChange((token) => seen.push(token));
    captured.listener?.({ data: 'ExponentPushToken[rotated]' });
    captured.listener?.({ data: 'bad token' });
    expect(seen).toEqual(['ExponentPushToken[rotated]']);
    unsubscribe();
    expect(remove).toHaveBeenCalledOnce();
  });
});

describe('separate login/register screens (no toggles)', () => {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const read = (relative: string) => readFileSync(path.join(appRoot, relative), 'utf8');

  it('login and register are separate routes with fixed purposes', () => {
    expect(read('app/(auth)/login.tsx')).toContain('<AuthScreen purpose="login" />');
    expect(read('app/(auth)/register.tsx')).toContain('<AuthScreen purpose="signup" />');
    const layout = read('app/(auth)/_layout.tsx');
    expect(layout).toContain('name="login"');
    expect(layout).toContain('name="register"');
  });

  it('login is email only; register adds a mandatory mobile number; no toggles or notices', () => {
    const screen = read('src/components/auth-screen.tsx');
    expect(screen).toContain("t('auth.email')");
    expect(screen).toContain("t('auth.emailPlaceholder')");
    expect(screen).toContain("t('validation.invalidEmail')");
    // Mobile number field renders only on the register screen.
    expect(screen).toContain('{!isLogin ? (');
    expect(screen).toContain("t('auth.phone')");
    expect(screen).toContain("t('auth.phonePlaceholder')");
    expect(screen).toContain("t('validation.invalidPhone')");
    // Both fields are validated before the code is requested.
    expect(screen).toContain(
      'const detailsValid = normalizedEmail !== null && (isLogin || normalizedPhone !== null);',
    );
    expect(screen).toContain('disabled={!detailsValid}');
    // Sheet copy: welcome-back login, register-as-partner link/title.
    expect(screen).toContain("t('mobile.riderWelcomeBack')");
    expect(screen).toContain("t('mobile.riderRegisterAsPartner')");
    expect(screen).toContain("t('auth.login')");
    expect(screen).toContain("t('auth.sendOtp')");
    expect(screen).toContain('/(auth)/register');
    expect(screen).toContain('/(auth)/login');
    for (const removed of [
      'emailOrPhone',
      'whatsappUnavailable',
      'verifyByEmail',
      'verifyByMobile',
      'bothRequired',
      'mobileNoVerification',
      'fullName',
      'modeLogin',
      'modeSignup',
      'mobileVerificationUnavailable',
      'not_available',
      'isChannelNotAvailable',
    ]) {
      expect(screen).not.toContain(removed);
    }
  });
});
