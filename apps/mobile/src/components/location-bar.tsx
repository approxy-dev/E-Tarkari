import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import { theme, TOUCH_TARGET } from '../lib/theme';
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
          <View style={styles.body}>
            <Text style={styles.caption}>{t('web.location.deliverTo')}</Text>
            <Text style={styles.label} numberOfLines={2}>
              {label}
            </Text>
          </View>
          <Text style={styles.change}>{t('web.location.chooseLocation')}</Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    minHeight: TOUCH_TARGET,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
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
  captionOnDark: { color: theme.onPrimary },
  labelOnDark: { color: theme.sand, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  changeOnDark: {
    color: theme.orangeText,
    backgroundColor: theme.orangeSoft,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  body: { flex: 1, minWidth: 160, gap: 2 },
  caption: { fontSize: 13, fontWeight: '700', color: theme.muted, textTransform: 'uppercase' },
  label: { fontSize: 16, fontWeight: '600', color: theme.ink },
  change: {
    fontSize: 15,
    fontWeight: '700',
    color: theme.primary,
    flexShrink: 1,
    textAlign: 'right',
  },
});
