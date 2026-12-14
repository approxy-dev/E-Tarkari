import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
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
 */
export function GateScreen() {
  const { gate, t, retryConfig } = useApp();

  if (gate.kind === 'proceed') return null;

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
              {t('mobile.configErrorTitle')}
            </Text>
            <Text style={styles.message}>{t('mobile.configErrorBody')}</Text>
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
