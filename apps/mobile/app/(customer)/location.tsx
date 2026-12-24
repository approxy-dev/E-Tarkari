import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../src/components/text';
import { Notice } from '../../src/components/discovery-ui';
import { PrimaryButton, SecondaryButton } from '../../src/components/ui';
import { useApp } from '../../src/lib/app-provider';
import { useCustomer } from '../../src/lib/customer-provider';
import {
  CITY_PRESETS,
  gpsLocation,
  parseManualPin,
  presetLocation,
  type CityPreset,
} from '../../src/lib/location';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../src/lib/theme';

/**
 * Location picker (T10.03): GPS on explicit tap (permission asked
 * only here, never on launch), city presets, and manual
 * coordinates — in that order of effort, never as a gate. GPS
 * reports unavailable honestly on runtimes without the native
 * module, and the manual pin flow is always beside it.
 * Precise coordinates are never logged or printed back.
 */
export default function LocationScreen() {
  const { t } = useApp();
  const { location, setLocation, locationProvider } = useCustomer();
  const router = useRouter();
  const [notice, setNotice] = useState<{ message: string; isError: boolean } | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsAvailable, setGpsAvailable] = useState<boolean | null>(null);
  const [latitudeText, setLatitudeText] = useState('');
  const [longitudeText, setLongitudeText] = useState('');
  const [labelText, setLabelText] = useState('');

  useEffect(() => {
    let cancelled = false;
    void locationProvider.permissionStatus().then((status) => {
      if (!cancelled) setGpsAvailable(status !== 'unavailable');
    });
    return () => {
      cancelled = true;
    };
  }, [locationProvider]);

  const choose = (next: Parameters<typeof setLocation>[0]) => {
    setLocation(next);
    router.back();
  };

  const useMyLocation = async () => {
    setLocating(true);
    setNotice(null);
    try {
      const permission = await locationProvider.requestPermission();
      if (permission === 'unavailable') {
        setGpsAvailable(false);
        setNotice({ message: t('mobile.gpsUnavailable'), isError: true });
        return;
      }
      if (permission !== 'granted') {
        setNotice({ message: t('web.location.denied'), isError: true });
        return;
      }
      const outcome = await locationProvider.currentPosition();
      switch (outcome.kind) {
        case 'available':
          choose(gpsLocation(outcome.latitude, outcome.longitude));
          return;
        case 'permission-denied':
          setNotice({ message: t('web.location.denied'), isError: true });
          return;
        case 'timeout':
          setNotice({ message: t('web.location.timeout'), isError: true });
          return;
        case 'outside-nepal':
          setNotice({ message: t('web.location.outsideNepal'), isError: true });
          return;
        case 'unavailable':
          setNotice({
            message:
              outcome.reason === 'module-missing'
                ? t('mobile.gpsUnavailable')
                : t('web.location.unavailable'),
            isError: true,
          });
          return;
      }
    } finally {
      setLocating(false);
    }
  };

  const choosePreset = (preset: CityPreset) => {
    choose(presetLocation(preset, t(`console.store.cities.${preset.id}`)));
  };

  const submitManual = () => {
    const pin = parseManualPin(latitudeText, longitudeText, labelText);
    if (pin === null) {
      setNotice({ message: t('web.location.invalidCoordinates'), isError: true });
      return;
    }
    choose(pin.label === '' ? { ...pin, label: t('web.location.manualPin') } : pin);
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.hint}>{t('web.location.pickerHint')}</Text>
      {location !== null ? (
        <Text style={styles.current}>
          {t('web.location.currentPin', {
            label: location.label !== '' ? location.label : t('web.location.currentLocation'),
          })}
        </Text>
      ) : (
        <Text style={styles.current}>{t('web.location.noPin')}</Text>
      )}
      <Notice notice={notice} />

      <PrimaryButton
        label={locating ? t('web.location.locating') : t('web.location.useMyLocation')}
        onPress={() => void useMyLocation()}
        busy={locating}
      />
      {gpsAvailable === false ? (
        <Text style={styles.hint}>{t('mobile.gpsUnavailable')}</Text>
      ) : null}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('mobile.cityPresets')}
      </Text>
      <View style={styles.presetGrid}>
        {CITY_PRESETS.map((preset) => {
          const name = t(`console.store.cities.${preset.id}`);
          const selected =
            location?.source === 'preset' &&
            location.latitude === preset.latitude &&
            location.longitude === preset.longitude;
          return (
            <Pressable
              key={preset.id}
              accessibilityRole="button"
              accessibilityLabel={name}
              accessibilityState={{ selected }}
              onPress={() => choosePreset(preset)}
              style={[styles.preset, selected && styles.presetSelected]}
            >
              <Text style={[styles.presetText, selected && styles.presetTextSelected]}>{name}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('web.location.enterManually')}
      </Text>
      <Text style={styles.hint}>{t('mobile.coordinatesHint')}</Text>
      <Text style={styles.fieldLabel}>{t('web.location.latitude')}</Text>
      <TextInput
        value={latitudeText}
        onChangeText={setLatitudeText}
        placeholder={t('web.location.latitudePlaceholder')}
        placeholderTextColor={theme.muted}
        accessibilityLabel={t('web.location.latitude')}
        keyboardType="decimal-pad"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <Text style={styles.fieldLabel}>{t('web.location.longitude')}</Text>
      <TextInput
        value={longitudeText}
        onChangeText={setLongitudeText}
        placeholder={t('web.location.longitudePlaceholder')}
        placeholderTextColor={theme.muted}
        accessibilityLabel={t('web.location.longitude')}
        keyboardType="decimal-pad"
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.input}
      />
      <Text style={styles.fieldLabel}>{t('web.location.labelOptional')}</Text>
      <TextInput
        value={labelText}
        onChangeText={setLabelText}
        placeholder={t('web.location.labelPlaceholder')}
        placeholderTextColor={theme.muted}
        accessibilityLabel={t('web.location.labelOptional')}
        autoCorrect={false}
        style={styles.input}
      />
      <PrimaryButton label={t('web.location.setLocation')} onPress={submitManual} />

      {location !== null ? (
        <SecondaryButton label={t('web.location.clearLocation')} onPress={() => choose(null)} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 20,
    gap: 14,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  hint: { fontSize: 15, lineHeight: 22, color: theme.muted },
  current: { fontSize: 16, fontWeight: '600', color: theme.ink },
  sectionTitle: { fontSize: 19, fontWeight: '700', color: theme.ink, marginTop: 8 },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  preset: {
    minHeight: TOUCH_TARGET,
    minWidth: '30%',
    flexGrow: 1,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  presetSelected: { borderColor: theme.primary, backgroundColor: theme.primary },
  presetText: { fontSize: 16, fontWeight: '600', color: theme.ink },
  presetTextSelected: { color: theme.onPrimary },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: theme.ink },
  input: {
    minHeight: TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.border,
    backgroundColor: theme.card,
    paddingHorizontal: 16,
    fontSize: 16,
    color: theme.ink,
  },
});
