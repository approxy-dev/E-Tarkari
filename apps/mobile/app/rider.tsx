import { StyleSheet, Text, View } from 'react-native';
import { formatNepaliPhone, normalizeNepaliPhone } from '@etarkari/shared/constants';
import { formatMoney } from '@etarkari/shared/money';

/** Proves packages/shared works inside React Native (money + phone + enum-free utils). */
export default function RiderScreen() {
  const normalized = normalizeNepaliPhone('9812345678');
  const earnings = formatMoney('1842.50');

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Rider (placeholder)</Text>
      <Text style={styles.row}>Phone: {normalized ? formatNepaliPhone(normalized) : '-'}</Text>
      <Text style={styles.row}>Today: {earnings}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, gap: 8, backgroundColor: '#fafafa' },
  heading: { fontSize: 22, fontWeight: '700' },
  row: { fontSize: 16, color: '#404040' },
});
