import { Link } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { dictionaries } from '@etarkari/shared/i18n';

/**
 * Phase 0 shell. Phase 7 replaces this with the customer flow (browse, cart,
 * checkout, live tracking) and the rider flow (offers, handover code, earnings).
 */
export default function HomeScreen() {
  const en = dictionaries.en;
  const ne = dictionaries.ne;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{en.common.appName}</Text>
      <Text style={styles.subtitle}>
        {ne.common.appName} - {ne.common.language}
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Customer app</Text>
        <Text style={styles.cardBody}>
          Browse stores and order fresh vegetables. Arrives in Phase 7.
        </Text>
        <Link href="/rider" style={styles.link}>
          Open rider view
        </Link>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Rider app</Text>
        <Text style={styles.cardBody}>
          {en.rider.availableDeliveries} - {en.rider.todayEarnings}
        </Text>
      </View>

      <Text style={styles.note}>{en.order.estimateNote}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, backgroundColor: '#fafafa', flexGrow: 1 },
  title: { fontSize: 32, fontWeight: '700', color: '#14532d' },
  subtitle: { fontSize: 16, color: '#525252' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    gap: 6,
    borderWidth: 1,
    borderColor: '#e5e5e5',
  },
  cardTitle: { fontSize: 18, fontWeight: '600', color: '#171717' },
  cardBody: { fontSize: 14, color: '#525252' },
  link: { marginTop: 8, color: '#16a34a', fontWeight: '600' },
  note: { fontSize: 12, color: '#737373', marginTop: 8 },
});
