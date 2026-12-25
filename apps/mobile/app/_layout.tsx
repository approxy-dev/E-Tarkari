import { Stack, useRouter, useSegments, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from '../src/components/text';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '../src/components/error-boundary';
import { GateScreen } from '../src/components/gate-screen';
import { LanguagePickScreen } from '../src/components/language-pick';
import { notificationRoute, type PushTap } from '../src/lib/account';
import { AppProvider, useApp } from '../src/lib/app-provider';
import { ConnectivityProvider } from '../src/lib/connectivity-provider';
import { useAppFonts } from '../src/lib/fonts';
import {
  loadExpoNotificationsModule,
  subscribeNotificationTaps,
} from '../src/lib/expo-push-provider';
import { requiredGroup, routeRedirect } from '../src/lib/routing';
import { theme } from '../src/lib/theme';

/**
 * Root layout (T10.01): splash → config gate → language pick (first
 * run) → role-guarded route groups. The guard decision is pure
 * (lib/routing.ts); this layout only applies it, so deep links and
 * back-stack state can never park a user in the wrong group.
 *
 * Push taps (T10.05) subscribe here, behind the guarded
 * expo-notifications seam: the response listener plus the
 * cold-start last response feed one pending tap, routed by the
 * same `notificationRoute` decision as the inbox. The tap is
 * held until the gate passes and a session sits in its correct
 * group — a cold start may land on login while the stored
 * session restores, and the destination applies after sign-in
 * rather than being dropped or forcing a route the guard would
 * undo.
 */

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { gate, languageChosen, sessionStatus, user, t } = useApp();
  // Brand fonts (Baloo 2 + Mukta) load behind the splash; on error
  // the app still opens in the system face rather than bricking.
  const [fontsLoaded, fontError] = useAppFonts();
  const segments = useSegments();
  const router = useRouter();

  const ready =
    gate.kind !== 'loading' && sessionStatus !== 'loading' && (fontsLoaded || fontError !== null);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  const required = requiredGroup(sessionStatus, user?.role ?? null);
  const currentGroup: string | undefined = segments[0];

  useEffect(() => {
    if (gate.kind !== 'proceed' || required === 'wait') return;
    if (!languageChosen && sessionStatus === 'signed-out') return;
    // Guests may sit in (customer) browsing or (auth) logging in;
    // signed-in users are pinned to their role group.
    const redirect = routeRedirect(sessionStatus, user?.role ?? null, currentGroup);
    if (redirect !== null) router.replace(redirect as Href);
  }, [gate.kind, required, currentGroup, languageChosen, sessionStatus, user, router]);

  // Push taps: subscribe once for the app's lifetime. With
  // expo-notifications absent this is a no-op (phase10-notes §5);
  // when the package lands, taps start arriving unchanged.
  const [pendingTap, setPendingTap] = useState<PushTap | null>(null);
  useEffect(
    () =>
      subscribeNotificationTaps(loadExpoNotificationsModule(), (tap) => {
        setPendingTap(tap);
      }),
    [],
  );

  useEffect(() => {
    if (pendingTap === null) return;
    if (gate.kind !== 'proceed' || sessionStatus !== 'signed-in' || user === null) return;
    if (required === 'wait' || currentGroup !== required) return;
    const route = notificationRoute({ data: pendingTap.data, role: user.role });
    setPendingTap(null);
    // navigate (not push): a second tap for the same order pops
    // back to the open detail instead of stacking a duplicate.
    router.navigate(route.href as Href);
  }, [pendingTap, gate.kind, sessionStatus, user, required, currentGroup, router]);

  if (gate.kind !== 'proceed') return <GateScreen />;

  if (sessionStatus === 'loading') {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={styles.loadingText} accessibilityLiveRegion="polite">
          {t('common.loading')}
        </Text>
      </View>
    );
  }

  if (!languageChosen && sessionStatus === 'signed-out') return <LanguagePickScreen />;

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.primary },
          headerTintColor: theme.onPrimary,
          headerTitleStyle: { fontFamily: theme.fontDisplay, fontWeight: '600' },
          contentStyle: { backgroundColor: theme.cream },
        }}
      >
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(customer)" options={{ headerShown: false }} />
        <Stack.Screen name="unsupported" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AppProvider>
          <ConnectivityProvider>
            <RootNavigator />
          </ConnectivityProvider>
        </AppProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: theme.cream,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  loadingText: { fontFamily: theme.fontSans, fontSize: 17, color: theme.muted },
});
