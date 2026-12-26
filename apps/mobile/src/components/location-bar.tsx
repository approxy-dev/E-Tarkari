import { Pressable, StyleSheet } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import { theme } from '../lib/theme';
import { ChevronDownIcon, PinIcon } from './icons';

/**
 * The deliver-to bar (T10.03): current pin label or the invitation
 * to set one. Precise coordinates are never printed here.
 */
export function LocationBar({
  onPress,
  onDark = false,
}: {
  onPress: () => void;
  /** Rendered inside the dark-green home header (2026-12-23 sheet). */
  onDark?: boolean;
}) {
  const { t } = useApp();
  const { location } = useCustomer();
  const label =
    location === null
      ? onDark
        ? `${t('web.location.deliverTo')} · ${t('web.location.chooseLocation')}`
        : t('web.location.noPin')
      : location.label !== ''
        ? t('web.location.currentPin', { label: location.label })
        : t('web.location.currentPin', { label: t('web.location.currentLocation') });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        location === null
          ? t('mobile.locationButtonNoPin')
          : t('mobile.locationButtonLabel', {
              label: location.label !== '' ? location.label : t('web.location.currentLocation'),
            })
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.bar,
        onDark && styles.barOnDark,
        pressed && (onDark ? styles.barOnDarkPressed : styles.barPressed),
      ]}
    >
      {onDark ? (
        <>
          <PinIcon color={theme.sand} size={18} />
          <Text style={styles.labelOnDark} numberOfLines={1}>
            {label}
          </Text>
          <ChevronDownIcon color={theme.sand} size={16} />
        </>
      ) : (
        <>
          <PinIcon color={theme.primary} size={20} />
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
          <ChevronDownIcon color={theme.muted} size={18} />
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: theme.card,
    borderColor: theme.hairline,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  barPressed: { backgroundColor: theme.cream },
  barOnDark: {
    backgroundColor: 'transparent',
    borderColor: 'transparent',
    padding: 0,
    minHeight: 32,
    flexWrap: 'nowrap',
    gap: 6,
    justifyContent: 'flex-start',
  },
  barOnDarkPressed: { opacity: 0.85 },
  labelOnDark: { color: theme.sand, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  label: { flex: 1, fontSize: 15.5, fontWeight: '600', color: theme.ink },
});
