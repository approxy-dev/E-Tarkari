import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { appVersion } from '../lib/api';
import { theme } from '../lib/theme';
import { BrandHeader, LanguageToggle, PrimaryButton, Screen, SecondaryButton } from './ui';

/**
 * Cold-start gate screens (T10.01): loading (splash-adjacent),
 * config unavailable with retry, maintenance, and force-update.
 * Rendered by the root layout instead of the navigator whenever the
 * gate decision is not `proceed` — never a white screen. The
 * support phone from `/app/config` is a tap-to-call action when
 * published; an empty value hides it.
 *
 * Force-update (rehearsed T11.06): Android gets an update button
 * deep-linking the Play listing by package id (`market://` — no
 * store URL is invented; the id is app.json's). iOS has no App
 * Store id until the listing exists, so it keeps retry + support
 * call rather than guessing a URL. Retry re-reads config, so
 * lowering `min_app_version` server-side un-gates the app without
 * a reinstall — the rollback lever the release runbook records.
 */
export function GateScreen() {
  const { gate, t, retryConfig } = useApp();

  if (gate.kind === 'proceed' || gate.kind === 'proceed-offline') return null;

  return (
    <Screen>
      <BrandHeader />
      <View style={styles.body}>
        {gate.kind === 'loading' ? (
          <>
            <ActivityIndicator size="large" color={theme.primary} />
            <Text style={styles.message} accessibilityLiveRegion="polite">
              {t('common.loading')}
            </Text>
          </>
        ) : null}

        {gate.kind === 'unavailable' ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {t('mobile.offlineEmptyTitle')}
            </Text>
            <Text style={styles.message}>{t('mobile.offlineEmptyBody')}</Text>
            <PrimaryButton label={t('common.retry')} onPress={retryConfig} />
          </>
        ) : null}

        {gate.kind === 'maintenance' ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {t('mobile.maintenanceTitle')}
            </Text>
            <Text style={styles.message}>{t('mobile.maintenanceBody')}</Text>
            <PrimaryButton label={t('common.retry')} onPress={retryConfig} />
            <SupportCall phone={gate.supportPhone} />
          </>
        ) : null}

        {gate.kind === 'force-update' ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {t('mobile.updateTitle')}
            </Text>
            <Text style={styles.message}>{t('mobile.updateBody')}</Text>
            <Text style={styles.message}>
              {t('mobile.versionLabel', { version: appVersion() })}
            </Text>
            {Platform.OS === 'android' ? (
              <PrimaryButton
                label={t('mobile.updateButton')}
                onPress={() => {
                  void Linking.openURL('market://details?id=np.etarkari.app').catch(
                    () => undefined,
                  );
                }}
              />
            ) : null}
            <PrimaryButton label={t('common.retry')} onPress={retryConfig} />
            <SupportCall phone={gate.supportPhone} />
          </>
        ) : null}
      </View>
      <LanguageToggle />
    </Screen>
  );
}

function SupportCall({ phone }: { phone: string }) {
  const { t } = useApp();
  if (phone.trim() === '') return null;
  const label = t('mobile.supportCall', { phone });
  return (
    <SecondaryButton
      label={label}
      onPress={() => {
        void Linking.openURL(`tel:${phone}`);
      }}
    />
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center', gap: 16 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  message: { fontSize: 17, lineHeight: 25, color: theme.muted },
});
