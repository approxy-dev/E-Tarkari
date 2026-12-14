import { ScrollView, StyleSheet, Text } from 'react-native';
import { Card, CardTitle } from '../../../src/components/checkout-ui';
import { RiderProfileSummary } from '../../../src/components/rider-ui';
import { useApp } from '../../../src/lib/app-provider';
import { useRider } from '../../../src/lib/rider-provider';
import { theme } from '../../../src/lib/theme';

/**
 * Earnings tab placeholder (T10.06): earnings, COD due and
 * payout requests land in T10.08. Honest copy only — no invented
 * figures; the commission terms already on the profile are real
 * and shown from the profile summary when it exists. Payout
 * method/account is collected per payout request there (T6.08),
 * not at onboarding; the note says so before riders look for it
 * in the onboarding form.
 */
export default function RiderEarningsScreen() {
  const { t } = useApp();
  const { profile } = useRider();

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      <Text style={styles.title} accessibilityRole="header">
        {t('mobile.riderEarningsTitle')}
      </Text>
      <Card>
        <CardTitle title={t('rider.todayEarnings')} />
        <Text style={styles.cardLine}>{t('mobile.riderEarningsBody')}</Text>
        <Text style={styles.cardLine}>{t('mobile.riderEarningsPayoutNote')}</Text>
      </Card>
      {profile !== null ? <RiderProfileSummary profile={profile} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: { padding: 20, gap: 14, paddingBottom: 32 },
  title: { fontSize: 26, fontWeight: '700', color: theme.ink },
  cardLine: { fontSize: 16, lineHeight: 23, color: theme.muted },
});
