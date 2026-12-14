import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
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
} from '../../src/components/ui';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { renderApiError } from '../../src/lib/errors';
import { theme, TOUCH_TARGET } from '../../src/lib/theme';

/**
 * Phone OTP login/signup (T10.01 foundation; device registration is
 * T10.02). One screen, two steps: phone (+ name/role for signup),
 * then the 6-digit code. Role choice exists only for signup —
 * login's role comes from the account, and the root guard routes
 * by it. Errors render from error codes (lib/errors.ts); the code
 * and phone are never logged.
 */

type Mode = 'login' | 'signup';
type Role = 'customer' | 'rider';

export default function LoginScreen() {
  const { t, locale, signIn, sessionExpiredNotice, clearSessionExpiredNotice } = useApp();
  const [mode, setMode] = useState<Mode>('login');
  const [role, setRole] = useState<Role>('customer');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearInterval(timer.current);
    },
    [],
  );

  const startResendCountdown = (seconds: number) => {
    setResendIn(seconds);
    if (timer.current !== null) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setResendIn((value) => {
        if (value <= 1 && timer.current !== null) clearInterval(timer.current);
        return Math.max(0, value - 1);
      });
    }, 1000);
  };

  const normalizedPhone = normalizeNepaliPhone(phone);
  const phoneValid = normalizedPhone !== null;
  const nameValid = mode === 'login' || fullName.trim().length >= 2;

  const sendCode = async () => {
    if (!phoneValid || !nameValid || busy) return;
    setBusy(true);
    setError(null);
    clearSessionExpiredNotice();
    try {
      const result = await getApiClient().operations.requestOtp({
        body: { phone, purpose: mode, language: locale },
      });
      setStep('code');
      startResendCountdown(result.resendAfterSeconds);
    } catch (caught) {
      setError(renderApiError(caught, locale).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const auth = await getApiClient().operations.verifyOtp({
        body:
          mode === 'signup'
            ? {
                phone,
                code,
                purpose: 'signup',
                role,
                fullName: fullName.trim(),
                preferredLanguage: locale,
                deviceInfo: Platform.OS,
              }
            : { phone, code, purpose: 'login', deviceInfo: Platform.OS },
      });
      await signIn(auth);
      // The root guard routes by role from here.
    } catch (caught) {
      setError(renderApiError(caught, locale).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <BrandHeader />
          <Text style={styles.title} accessibilityRole="header">
            {step === 'phone' ? t('web.auth.title') : t('web.auth.codeTitle')}
          </Text>
          <Text style={styles.subtitle}>
            {step === 'phone'
              ? t('web.auth.subtitle')
              : t('web.auth.codeSentTo', { phone: normalizedPhone ?? phone })}
          </Text>

          {sessionExpiredNotice && step === 'phone' ? (
            <ErrorBanner message={t('auth.sessionExpired')} />
          ) : null}
          {error !== null ? <ErrorBanner message={error} /> : null}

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

              {mode === 'signup' ? (
                <>
                  <Text style={styles.label}>{t('mobile.rolePrompt')}</Text>
                  <View style={styles.modeRow}>
                    <ModeButton
                      label={t('mobile.roleCustomer')}
                      selected={role === 'customer'}
                      onPress={() => setRole('customer')}
                    />
                    <ModeButton
                      label={t('mobile.roleRider')}
                      selected={role === 'rider'}
                      onPress={() => setRole('rider')}
                    />
                  </View>
                  <Text style={styles.label}>{t('web.auth.fullName')}</Text>
                  <TextInput
                    accessibilityLabel={t('web.auth.fullName')}
                    autoComplete="name"
                    onChangeText={setFullName}
                    placeholder={t('web.auth.fullNamePlaceholder')}
                    placeholderTextColor={theme.muted}
                    style={styles.input}
                    value={fullName}
                  />
                </>
              ) : null}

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
              <PrimaryButton
                label={busy ? t('web.auth.sending') : t('auth.sendOtp')}
                onPress={() => void sendCode()}
                disabled={!phoneValid || !nameValid}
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
                onChangeText={(value) => setCode(value.replace(/\D/g, ''))}
                placeholder="••••••"
                placeholderTextColor={theme.muted}
                style={[styles.input, styles.codeInput]}
                value={code}
              />
              <PrimaryButton
                label={busy ? t('web.auth.verifying') : t('auth.verify')}
                onPress={() => void verify()}
                disabled={code.length !== 6}
                busy={busy}
              />
              <SecondaryButton
                label={resendIn > 0 ? t('auth.resendIn', { seconds: resendIn }) : t('auth.resend')}
                onPress={() => void sendCode()}
                disabled={resendIn > 0 || busy}
              />
              <SecondaryButton
                label={t('web.auth.changePhone')}
                onPress={() => {
                  setStep('phone');
                  setCode('');
                  setError(null);
                }}
                disabled={busy}
              />
            </>
          )}

          <LanguageToggle />
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

function ModeButton({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Text
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.modeButton, selected && styles.modeButtonSelected]}
    >
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { gap: 14, paddingBottom: 24 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  subtitle: { fontSize: 16, lineHeight: 23, color: theme.muted },
  label: { fontSize: 15, fontWeight: '600', color: theme.ink },
  hint: { fontSize: 14, color: theme.muted },
  input: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 12,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 17,
    paddingHorizontal: 14,
  },
  codeInput: { fontSize: 24, letterSpacing: 6, textAlign: 'center' },
  modeRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  modeButton: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1.5,
    borderColor: theme.border,
    borderRadius: 12,
    backgroundColor: theme.card,
    color: theme.ink,
    fontSize: 15,
    fontWeight: '600',
    paddingHorizontal: 14,
    paddingVertical: 12,
    overflow: 'hidden',
  },
  modeButtonSelected: {
    borderColor: theme.primary,
    backgroundColor: theme.primary,
    color: theme.onPrimary,
  },
});
