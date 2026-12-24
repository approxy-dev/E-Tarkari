import { useRouter, type Href } from 'expo-router';
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  BrandHeader,
  BrandMark,
  ErrorBanner,
  LanguageToggle,
  PrimaryButton,
  SecondaryButton,
} from './ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, TextInput } from './text';
import { appVersion, getApiClient } from '../lib/api';
import { useApp } from '../lib/app-provider';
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
  sanitizeCodeInput,
  type AuthMode,
} from '../lib/auth-flow';
import { APP_DEVICE_NAME, APP_ROLE } from '../lib/app-identity';
import { renderApiError } from '../lib/errors';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../lib/theme';

/**
 * Shared body of the separate login and register screens. Each
 * route fixes the purpose (`login` vs `signup`); there are no mode
 * or channel toggles. Login asks for email only. Register asks for
 * email and mobile number, both mandatory and format-validated
 * before sending; the code goes to the email and the mobile number
 * is stored unverified at signup. The signup role is fixed by the
 * binary (app-identity.ts), and profile details come after sign-in.
 *
 * Errors render from error codes (lib/errors.ts). The email, mobile
 * number and code are never logged.
 *
 * A stored session restores on cold start and the root guard routes
 * past these screens; they show for signed-out and expired
 * sessions.
 */
export function AuthScreen({ purpose }: { purpose: AuthMode }) {
  const { t, locale, signIn, sessionExpiredNotice, clearSessionExpiredNotice } = useApp();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [flow, dispatch] = useReducer(loginFlowReducer, initialLoginFlow);
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const { step, busy, resendInSeconds } = flow;
  const isLogin = purpose === 'login';

  useEffect(() => {
    timer.current = setInterval(() => dispatch({ type: 'tick' }), 1000);
    return () => {
      if (timer.current !== null) clearInterval(timer.current);
    };
  }, []);

  const normalizedEmail = normalizeEmailInput(email);
  const normalizedPhone = normalizePhoneInput(phone);
  const detailsValid = normalizedEmail !== null && (isLogin || normalizedPhone !== null);
  const normalizedCode = normalizeCodeInput(code);

  const sendCode = async () => {
    if (!detailsValid || normalizedEmail === null || busy) return;
    dispatch({ type: 'requestStarted' });
    setError(null);
    clearSessionExpiredNotice();
    try {
      const body = buildOtpRequestBody({
        email: normalizedEmail,
        purpose,
        language: locale,
      });
      const result = await getApiClient().operations.requestOtp({ body });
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
    if (!isLogin && normalizedPhone === null) return;
    dispatch({ type: 'verifyStarted' });
    setError(null);
    const deviceInfo = deviceInfoString({
      platform: Platform.OS,
      appVersion: appVersion(),
      locale,
      appName: APP_DEVICE_NAME,
    });
    const body =
      purpose === 'signup' && normalizedPhone !== null
        ? buildOtpVerifyBody({
            purpose: 'signup',
            email: normalizedEmail,
            phone: normalizedPhone,
            code: normalizedCode,
            role: APP_ROLE,
            preferredLanguage: locale,
            deviceInfo,
          })
        : buildOtpVerifyBody({
            purpose: 'login',
            email: normalizedEmail,
            code: normalizedCode,
            deviceInfo,
          });
    try {
      const auth = await getApiClient().operations.verifyOtp({ body });
      await signIn(auth, isLogin ? undefined : APP_ROLE);
      // The root guard routes by role from here. Device registration
      // syncs inside signIn, only if push permission already exists.
    } catch (caught) {
      const rendered = renderApiError(caught, locale);
      const action = authErrorAction(rendered);
      setError(rendered.message);
      if (action.clearCode) setCode('');
      dispatch({
        type: 'verifyFailed',
        retryAfterSeconds: rendered.retryAfterSeconds,
      });
      if (action.goToDetailsStep) dispatch({ type: 'changeDetails' });
    }
  };

  const switchScreen = () => {
    router.replace((isLogin ? '/(auth)/register' : '/(auth)/login') as Href);
  };

  return (
    <View style={styles.screen}>
      {/* Sheet top bar: Forest Night, Boss mark, name + partner line. */}
      <View style={[styles.topBar, { paddingTop: Math.max(14, insets.top + 8) }]}>
        <BrandMark size={40} tile={false} />
        <View style={styles.topBarBody}>
          <Text style={styles.topBarName}>{t('mobile.riderAppName')}</Text>
          <Text style={styles.topBarSub}>
            {t('mobile.riderPartnerNetwork')}
            {' · '}
            {t('mobile.versionLabel', { version: appVersion() })}
          </Text>
        </View>
      </View>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <BrandHeader />
          <View style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              {step === 'details'
                ? isLogin
                  ? t('mobile.riderWelcomeBack')
                  : t('mobile.riderRegisterAsPartner')
                : t('web.auth.codeTitle')}
            </Text>
            {step === 'details' ? (
              <Text style={styles.subtitle}>
                {isLogin ? t('mobile.riderLoginSubtitle') : t('mobile.riderRegisterSubtitle')}
              </Text>
            ) : null}
            {step === 'code' && normalizedEmail !== null ? (
              <Text style={styles.subtitle}>
                {t('web.auth.codeSentToEmail', { email: normalizedEmail })}
              </Text>
            ) : null}

            {isLogin && sessionExpiredNotice && step === 'details' ? (
              <ErrorBanner message={t('auth.sessionExpired')} />
            ) : null}
            {error !== null ? <ErrorBanner message={error} /> : null}

            {step === 'details' ? (
              <>
                <Text style={styles.label}>{t('auth.email')}</Text>
                <TextInput
                  accessibilityLabel={t('auth.email')}
                  autoComplete="email"
                  inputMode="email"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setEmail}
                  placeholder={t('auth.emailPlaceholder')}
                  placeholderTextColor={theme.muted}
                  style={styles.input}
                  textContentType="emailAddress"
                  value={email}
                />
                {email.length > 0 && normalizedEmail === null ? (
                  <Text style={styles.hint}>{t('validation.invalidEmail')}</Text>
                ) : null}
                {!isLogin ? (
                  <>
                    <Text style={styles.label}>{t('auth.phone')}</Text>
                    <View style={styles.phoneRow}>
                      <View style={styles.phonePrefix} accessibilityElementsHidden>
                        <Text style={styles.phonePrefixText}>+977</Text>
                      </View>
                      <TextInput
                        accessibilityLabel={t('auth.phone')}
                        autoComplete="tel"
                        inputMode="tel"
                        keyboardType="phone-pad"
                        autoCapitalize="none"
                        autoCorrect={false}
                        onChangeText={setPhone}
                        placeholder={t('auth.phonePlaceholder')}
                        placeholderTextColor={theme.muted}
                        style={styles.phoneInput}
                        textContentType="telephoneNumber"
                        value={phone}
                      />
                    </View>
                    {phone.length > 0 && normalizedPhone === null ? (
                      <Text style={styles.hint}>{t('validation.invalidPhone')}</Text>
                    ) : null}
                  </>
                ) : null}
                <PrimaryButton
                  label={busy ? t('web.auth.sending') : t('auth.sendOtp')}
                  onPress={() => void sendCode()}
                  disabled={!detailsValid}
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
                    dispatch({ type: 'changeDetails' });
                    setCode('');
                    setError(null);
                  }}
                  disabled={busy}
                />
              </>
            )}
          </View>
          {step === 'details' ? (
            <View style={styles.switchRow}>
              <Text style={styles.switchPrompt}>
                {isLogin ? t('mobile.riderNewPartner') : t('mobile.riderAlreadyPartner')}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isLogin ? t('mobile.riderRegisterAsPartner') : t('auth.login')}
                disabled={busy}
                onPress={switchScreen}
                style={styles.switchLink}
              >
                <Text style={styles.switchLinkText}>
                  {isLogin ? t('mobile.riderRegisterAsPartner') : t('auth.login')}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.languageRow}>
            <LanguageToggle />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  topBar: {
    backgroundColor: theme.deep,
    paddingHorizontal: 20,
    paddingBottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  topBarBody: { flex: 1, gap: 1 },
  topBarName: { fontSize: 20, fontWeight: '800', color: theme.onPrimary },
  topBarSub: { fontSize: 13, color: 'rgba(255,255,255,0.72)' },
  flex: { flex: 1 },
  content: {
    gap: 18,
    paddingHorizontal: 20,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  card: {
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 24,
    padding: 22,
    gap: 14,
    shadowColor: theme.deep,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  title: { fontSize: 26, fontWeight: '800', color: theme.deep },
  subtitle: { fontSize: 15, lineHeight: 22, color: theme.muted, marginTop: -8 },
  label: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: theme.muted,
    marginTop: 4,
  },
  hint: { fontSize: 14, lineHeight: 20, color: theme.muted },
  input: {
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: '#C9D2C9',
    borderRadius: 12,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 17,
    paddingHorizontal: 14,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: '#C9D2C9',
    borderRadius: 12,
    backgroundColor: theme.card,
    overflow: 'hidden',
  },
  phonePrefix: {
    justifyContent: 'center',
    paddingHorizontal: 14,
    backgroundColor: theme.cream,
    borderRightWidth: 1,
    borderRightColor: theme.border,
  },
  phonePrefixText: { fontSize: 17, fontWeight: '600', color: theme.ink },
  phoneInput: {
    flex: 1,
    color: theme.ink,
    fontSize: 17,
    paddingHorizontal: 14,
    minHeight: TOUCH_TARGET,
  },
  codeInput: { fontSize: 24, letterSpacing: 6, textAlign: 'center' },
  switchRow: {
    borderTopWidth: 1,
    borderTopColor: theme.border,
    paddingTop: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  switchPrompt: { fontSize: 15, color: theme.muted },
  switchLink: {
    minHeight: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  switchLinkText: {
    fontSize: 15,
    fontWeight: '800',
    color: theme.primary,
    textDecorationLine: 'underline',
  },
  languageRow: { alignItems: 'center' },
});
