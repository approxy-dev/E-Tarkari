import { useEffect, useReducer, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  BrandHeader,
  ErrorBanner,
  LanguageToggle,
  PrimaryButton,
  Screen,
  SecondaryButton,
  TrustStrip,
} from '../../src/components/ui';
import { appVersion, getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import {
  authErrorAction,
  deviceInfoString,
  fullNameProblem,
  initialLoginFlow,
  loginFlowReducer,
  normalizeCodeInput,
  normalizeEmailInput,
  normalizePhoneInput,
  sanitizeCodeInput,
  type AuthMode,
  type AuthRole,
  type VerificationChannel,
} from '../../src/lib/auth-flow';
import { APP_DEVICE_NAME, APP_ROLE } from '../../src/lib/app-identity';
import { renderApiError } from '../../src/lib/errors';
import { theme, TOUCH_TARGET } from '../../src/lib/theme';

/**
 * Phone OTP login/signup. One screen, two steps: phone (+ name
 * for signup), then the 6-digit code. Phase E split: signup role
 * is fixed by the binary (app-identity.ts) — there is no role
 * picker; login's role comes from the account and the root guard
 * sends a wrong-role session to the unsupported screen, which
 * points at the other app.
 *
 * Validation mirrors the API (auth-flow.ts): any Nepali mobile
 * spelling including Devanagari digits, name 2–100 on signup, code
 * exactly 6 digits. The normalized phone and ASCII code are what
 * travel; errors render from error codes (lib/errors.ts). The code
 * and phone are never logged.
 *
 * A stored session (expo-secure-store, token-store.ts) restores
 * on cold start and the root guard routes past this screen; it
 * shows for signed-out and expired sessions.
 */

export default function LoginScreen() {
  const { t, locale, signIn, sessionExpiredNotice, clearSessionExpiredNotice } = useApp();
  const [flow, dispatch] = useReducer(loginFlowReducer, initialLoginFlow);
  const role: AuthRole = APP_ROLE;
  const [fullName, setFullName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [channel, setChannel] = useState<VerificationChannel>('email');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showCodeHint, setShowCodeHint] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const { mode, step, busy, resendInSeconds } = flow;

  useEffect(() => {
    timer.current = setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => {
      if (timer.current !== null) clearInterval(timer.current);
    };
  }, []);

  const normalizedPhone = normalizePhoneInput(phone);
  const normalizedEmail = normalizeEmailInput(email);
  const phoneValid = normalizedPhone !== null;
  const emailValid = normalizedEmail !== null;
  const canSend = channel === 'email' && emailValid && (mode === 'login' || phoneValid);
  const nameProblem = mode === 'signup' ? fullNameProblem(fullName) : null;
  const normalizedCode = normalizeCodeInput(code);

  const setMode = (next: AuthMode) => {
    dispatch({ type: 'setMode', mode: next });
    setCode('');
    setError(null);
    setShowCodeHint(false);
    setNameTouched(false);
  };

  const sendCode = async () => {
    if (channel === 'sms') {
      setError(t('auth.mobileVerificationUnavailable'));
      return;
    }
    if (!canSend || normalizedEmail === null || busy) return;
    if (nameProblem !== null) {
      setNameTouched(true);
      return;
    }
    dispatch({ type: 'requestStarted' });
    setError(null);
    setShowCodeHint(false);
    clearSessionExpiredNotice();
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { email: normalizedEmail, channel: 'email', purpose: mode, language: locale },
      });
      setCode('');
      dispatch({ type: 'codeSent', resendAfterSeconds: result.resendAfterSeconds });
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      setError(rendered.message);
      dispatch({ type: 'requestFailed', retryAfterSeconds: rendered.retryAfterSeconds });
    }
  };

  const verify = async () => {
    if (normalizedCode === null || normalizedEmail === null || busy) return;
    if (mode === 'signup' && normalizedPhone === null) return;
    dispatch({ type: 'verifyStarted' });
    setError(null);
    const deviceInfo = deviceInfoString({
      platform: Platform.OS,
      appVersion: appVersion(),
      locale,
      appName: APP_DEVICE_NAME,
    });
    try {
      const auth = await getApiClient().operations.verifyOtp({
        body:
          mode === 'signup'
            ? {
                phone: normalizedPhone as string,
                email: normalizedEmail,
                channel: 'email' as const,
                code: normalizedCode,
                purpose: 'signup' as const,
                role,
                fullName: fullName.trim(),
                preferredLanguage: locale,
                deviceInfo,
              }
            : {
                email: normalizedEmail,
                channel: 'email' as const,
                code: normalizedCode,
                purpose: 'login' as const,
                deviceInfo,
              },
      });
      await signIn(auth, mode === 'signup' ? role : undefined);
      // The root guard routes by role from here. Device registration
      // syncs inside signIn, only if push permission already exists.
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const action = authErrorAction(rendered, flow.failedAttempts);
      setError(rendered.message);
      setShowCodeHint(action.showCodeHint);
      if (action.clearCode) setCode('');
      dispatch({
        type: 'verifyFailed',
        code: rendered.code,
        retryAfterSeconds: rendered.retryAfterSeconds,
      });
      if (action.goToPhoneStep) dispatch({ type: 'changePhone' });
    }
  };

  const nameError =
    nameTouched && nameProblem !== null
      ? t(
          nameProblem === 'required'
            ? 'validation.requiredField'
            : nameProblem === 'tooShort'
              ? 'validation.tooShort'
              : 'validation.tooLong',
        )
      : null;

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <BrandHeader />
          <View style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              {step === 'phone' ? t('web.auth.title') : t('web.auth.codeTitle')}
            </Text>
            <Text style={styles.subtitle}>
              {step === 'phone' ? t('web.auth.subtitle') : t('web.auth.codeSentToEmail', { email })}
            </Text>

            {sessionExpiredNotice && step === 'phone' ? (
              <ErrorBanner message={t('auth.sessionExpired')} />
            ) : null}
            {error !== null ? <ErrorBanner message={error} /> : null}
            {showCodeHint && step === 'code' ? (
              <Text style={styles.hint}>{t('mobile.codeHint')}</Text>
            ) : null}

            {step === 'phone' ? (
              <>
                <View style={styles.modeRow}>
                  <ModeButton
                    label={t('web.auth.modeLogin')}
                    selected={mode === 'login'}
                    onPress={() => setMode('login')}
                  />
                  <ModeButton
                    label={t('web.auth.modeSignup')}
                    selected={mode === 'signup'}
                    onPress={() => setMode('signup')}
                  />
                </View>

                <View style={styles.modeRow}>
                  <ModeButton
                    label={t('auth.verifyByEmail')}
                    selected={channel === 'email'}
                    onPress={() => setChannel('email')}
                  />
                  <ModeButton
                    label={t('auth.verifyByMobile')}
                    selected={channel === 'sms'}
                    dimmed
                    onPress={() => setChannel('sms')}
                  />
                </View>
                {channel === 'sms' ? (
                  <View style={styles.notice} accessibilityRole="alert">
                    <Text style={styles.noticeText}>{t('auth.mobileVerificationUnavailable')}</Text>
                  </View>
                ) : null}

                {mode === 'signup' ? (
                  <>
                    <Text style={styles.label}>{t('web.auth.fullName')}</Text>
                    <TextInput
                      accessibilityLabel={t('web.auth.fullName')}
                      autoComplete="name"
                      maxLength={100}
                      onBlur={() => setNameTouched(true)}
                      onChangeText={setFullName}
                      placeholder={t('web.auth.fullNamePlaceholder')}
                      placeholderTextColor={theme.muted}
                      style={styles.input}
                      value={fullName}
                    />
                    {nameError !== null ? <Text style={styles.fieldError}>{nameError}</Text> : null}
                  </>
                ) : null}

                {channel === 'email' || mode === 'signup' ? (
                  <>
                    <Text style={styles.label}>{t('auth.email')}</Text>
                    <TextInput
                      accessibilityLabel={t('auth.email')}
                      autoComplete="email"
                      inputMode="email"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      onChangeText={setEmail}
                      placeholder={t('auth.emailPlaceholder')}
                      placeholderTextColor={theme.muted}
                      style={styles.input}
                      value={email}
                    />
                    {email.length > 0 && !emailValid ? (
                      <Text style={styles.hint}>{t('validation.invalidEmail')}</Text>
                    ) : null}
                  </>
                ) : null}
                {mode === 'signup' ? (
                  <Text style={styles.hint}>{t('auth.bothRequired')}</Text>
                ) : null}
                {mode === 'signup' || channel === 'sms' ? (
                  <>
                    <Text style={styles.label}>{t('auth.phone')}</Text>
                    <TextInput
                      accessibilityLabel={t('auth.phone')}
                      autoComplete="tel"
                      inputMode="tel"
                      keyboardType="phone-pad"
                      onChangeText={setPhone}
                      placeholder={t('auth.phonePlaceholder')}
                      placeholderTextColor={theme.muted}
                      style={styles.input}
                      value={phone}
                    />
                    <Text style={styles.hint}>
                      {phone.length > 0 && !phoneValid
                        ? t('validation.invalidPhone')
                        : t('web.auth.phoneHint')}
                    </Text>
                  </>
                ) : null}
                <PrimaryButton
                  label={busy ? t('web.auth.sending') : t('auth.sendOtp')}
                  onPress={() => void sendCode()}
                  disabled={!canSend}
                  busy={busy}
                />
              </>
            ) : (
              <>
                <Text style={styles.label}>{t('auth.otp')}</Text>
                <TextInput
                  accessibilityLabel={t('auth.otp')}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  keyboardType="number-pad"
                  maxLength={6}
                  maxFontSizeMultiplier={1.3}
                  onChangeText={(value) => setCode(sanitizeCodeInput(value))}
                  placeholder="••••••"
                  placeholderTextColor={theme.muted}
                  style={[styles.input, styles.codeInput]}
                  textContentType="oneTimeCode"
                  value={code}
                />
                <PrimaryButton
                  label={busy ? t('web.auth.verifying') : t('auth.verify')}
                  onPress={() => void verify()}
                  disabled={normalizedCode === null}
                  busy={busy}
                />
                <SecondaryButton
                  label={
                    resendInSeconds > 0
                      ? t('auth.resendIn', { seconds: resendInSeconds })
                      : t('auth.resend')
                  }
                  onPress={() => void sendCode()}
                  disabled={resendInSeconds > 0 || busy}
                />
                <SecondaryButton
                  label={t('web.auth.changeIdentifier')}
                  onPress={() => {
                    dispatch({ type: 'changePhone' });
                    setCode('');
                    setError(null);
                    setShowCodeHint(false);
                  }}
                  disabled={busy}
                />
              </>
            )}

            <LanguageToggle />
          </View>
          <TrustStrip compact />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function ModeButton({
  label,
  selected,
  dimmed = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  /** Visually unavailable (mobile OTP) but still tappable so the
   * honest notice can be read; selection logic is unchanged. */
  dimmed?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.modeButton,
        dimmed && !selected && styles.modeButtonDimmed,
        selected && styles.modeButtonSelected,
        pressed && styles.modeButtonPressed,
      ]}
    >
      <Text style={[styles.modeButtonText, selected && styles.modeButtonTextSelected]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: 16, paddingBottom: 24 },
  card: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 20,
    padding: 20,
    gap: 14,
  },
  notice: {
    backgroundColor: theme.orangeSoft,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 14,
    padding: 14,
  },
  noticeText: { fontSize: 14.5, lineHeight: 21, fontWeight: '600', color: theme.orangeText },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  label: { fontSize: 15, fontWeight: '600', color: theme.ink },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  fieldError: { fontSize: 14, color: theme.danger },
  input: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 14,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 17,
    paddingHorizontal: 14,
  },
  codeInput: { fontSize: 24, letterSpacing: 6, textAlign: 'center' },
  modeRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
    backgroundColor: theme.soft,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 16,
    padding: 6,
  },
  modeButton: {
    minHeight: TOUCH_TARGET,
    flexGrow: 1,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 12,
    backgroundColor: theme.card,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  modeButtonDimmed: { opacity: 0.6 },
  modeButtonSelected: {
    borderColor: theme.primary,
    backgroundColor: theme.primary,
  },
  modeButtonPressed: { opacity: 0.85 },
  modeButtonText: { color: theme.ink, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  modeButtonTextDimmed: { color: theme.muted },
  modeButtonTextSelected: { color: theme.onPrimary },
});
