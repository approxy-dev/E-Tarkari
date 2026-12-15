import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../lib/app-provider';
import { useCustomer } from '../lib/customer-provider';
import { theme, TOUCH_TARGET } from '../lib/theme';

/**
 * The deliver-to bar (T10.03): current pin label or the invitation
 * to set one. Precise coordinates are never printed here.
 */
export function LocationBar({ onPress }: { onPress: () => void }) {
  const { t } = useApp();
  const { location } = useCustomer();
  const label =
    location === null
      ? t('web.location.noPin')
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
      style={({ pressed }) => [styles.bar, pressed && styles.barPressed]}
    >
      <View style={styles.body}>
        <Text style={styles.caption}>{t('web.location.deliverTo')}</Text>
        <Text style={styles.label} numberOfLines={2}>
          {label}
        </Text>
      </View>
      <Text style={styles.change}>{t('web.location.chooseLocation')}</Text>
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
