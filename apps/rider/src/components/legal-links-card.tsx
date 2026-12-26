import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import { LEGAL_DOCUMENTS, legalUrl } from '../lib/legal-links';
import { theme } from '../lib/theme';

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
    <View>
      {links.map((link) => (
        <Pressable
          key={link.document}
          accessibilityRole="link"
          accessibilityLabel={t(`web.legal.${link.document}.title`)}
          onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        >
          <Text style={styles.rowLabel}>{t(`web.legal.${link.document}.title`)}</Text>
          <Text style={styles.chevron} accessibilityElementsHidden>
            ›
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  rowPressed: { opacity: 0.7 },
  rowLabel: { flex: 1, fontSize: 16, fontWeight: '600', color: theme.ink },
  chevron: { fontSize: 24, color: theme.muted },
});
