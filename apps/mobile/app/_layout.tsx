import { Stack, useRouter, useSegments, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BrandSplash } from '../src/components/brand-splash';
import { ErrorBoundary } from '../src/components/error-boundary';
import { GateScreen } from '../src/components/gate-screen';
import { LanguagePickScreen } from '../src/components/language-pick';
import { notificationRoute, type PushTap } from '../src/lib/account';
import { AppProvider, useApp } from '../src/lib/app-provider';
import { ConnectivityProvider } from '../src/lib/connectivity-provider';
import { gateProceeds } from '../src/lib/config-gate';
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
  const { gate, languageChosen, sessionStatus, user } = useApp();
  // Brand fonts (Baloo 2 + Mukta) load behind the splash; on error
  // the app still opens in the system face rather than bricking.
  const [fontsLoaded, fontError] = useAppFonts();
  const segments = useSegments();
  const router = useRouter();

  const ready =
    gate.kind !== 'loading' && sessionStatus !== 'loading' && (fontsLoaded || fontError !== null);

  // Native splash hands over to the identical in-app BrandSplash
  // as soon as it mounts; `ready` then swaps splash for the app.
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  const required = requiredGroup(sessionStatus, user?.role ?? null);
  const currentGroup: string | undefined = segments[0];

  useEffect(() => {
    if (!gateProceeds(gate) || required === 'wait') return;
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
    if (!gateProceeds(gate) || sessionStatus !== 'signed-in' || user === null) return;
    if (required === 'wait' || currentGroup !== required) return;
    const route = notificationRoute({ data: pendingTap.data, role: user.role });
    setPendingTap(null);
    // navigate (not push): a second tap for the same order pops
    // back to the open detail instead of stacking a duplicate.
    router.navigate(route.href as Href);
  }, [pendingTap, gate.kind, sessionStatus, user, required, currentGroup, router]);

  if (!ready) return <BrandSplash />;

  if (!gateProceeds(gate)) return <GateScreen />;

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
