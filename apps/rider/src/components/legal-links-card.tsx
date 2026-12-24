import { Linking, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { LEGAL_DOCUMENTS, legalUrl } from '../lib/legal-links';
import { theme } from '../lib/theme';
import { SecondaryButton } from './ui';

/**
 * Terms / privacy / refund links (T11.08) for the account screens.
 * Opens the web store's bilingual legal pages in the browser, in
 * the app's current locale. Renders nothing until
 * `EXPO_PUBLIC_WEB_URL` is configured for the build — no URL is
 * invented (lib/legal-links.ts).
 */
export function LegalLinksCard() {
  const { t, locale } = useApp();
  const links = LEGAL_DOCUMENTS.map((document) => ({
    document,
    url: legalUrl(document, locale),
  })).filter((link): link is { document: typeof link.document; url: string } => link.url !== null);

  if (links.length === 0) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle} accessibilityRole="header">
        {t('mobile.legalTitle')}
      </Text>
      <Text style={styles.cardLine}>{t('mobile.legalBody')}</Text>
      {links.map((link) => (
        <SecondaryButton
          key={link.document}
          label={t(`web.legal.${link.document}.title`)}
          onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 8,
  },
  cardTitle: { fontSize: 16, fontWeight: '600', color: theme.ink },
  cardLine: { fontSize: 14, lineHeight: 20, color: theme.muted },
});
