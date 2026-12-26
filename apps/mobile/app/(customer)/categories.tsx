import { useRouter, type Href } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { CustomerHeader } from '../../src/components/customer-header';
import { Text } from '../../src/components/text';
import { FeedSkeleton } from '../../src/components/commerce-ui';
import {
  EmptyState,
  ErrorState,
  RemoteImage,
  SectionTitle,
} from '../../src/components/discovery-ui';
import { SavedDataNote } from '../../src/components/offline-banner';
import { getApiClient } from '../../src/lib/api';
import { useApp } from '../../src/lib/app-provider';
import { useCustomer } from '../../src/lib/customer-provider';
import { flattenCategories, localizedName } from '../../src/lib/discovery';
import { CONTENT_MAX_WIDTH, theme, TOUCH_TARGET } from '../../src/lib/theme';
import { useResource } from '../../src/lib/use-resource';

/**
 * Categories (redesign Phase E, design c2): the full category tree
 * as tappable rows (children indented); a tap opens the cross-store
 * catalog filtered to that category.
 */
export default function CategoriesScreen() {
  const { t, locale } = useApp();
  const router = useRouter();
  useCustomer();
  const categories = useResource(
    'categories',
    () => getApiClient().operations.getCategoryTree(),
    locale,
    { cacheKey: 'categories' },
  );
  const chips = categories.state.status === 'ready' ? flattenCategories(categories.state.data) : [];
  const images = new Map<string, string | null>();
  if (categories.state.status === 'ready') {
    const walk = (nodes: typeof categories.state.data) => {
      for (const node of nodes) {
        images.set(node.id, node.imageUrl);
        walk(node.children);
      }
    };
    walk(categories.state.data);
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.body}
      refreshControl={
        <RefreshControl
          refreshing={categories.refreshing}
          onRefresh={categories.refresh}
          tintColor={theme.primary}
        />
      }
    >
      <CustomerHeader bleed={16} showBack />
      <SectionTitle title={t('mobile.categoriesBrowse')} />
      {categories.state.status === 'ready' && categories.state.fromCache ? (
        <SavedDataNote savedAtMs={categories.state.savedAtMs} />
      ) : null}
      {categories.state.status === 'loading' ? <FeedSkeleton /> : null}
      {categories.state.status === 'error' ? (
        <ErrorState
          title={t('web.home.categoriesError')}
          error={categories.state.error}
          onRetry={categories.reload}
        />
      ) : null}
      {categories.state.status === 'ready' && chips.length === 0 ? (
        <EmptyState title={t('web.home.categoriesEmpty')} />
      ) : null}
      {chips.map((chip) => {
        const name = localizedName(chip.nameEn, chip.nameNe, locale);
        return (
          <Pressable
            key={chip.id}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.categoryProducts', { name })}
            onPress={() => router.push(`/(customer)/catalog?category=${chip.id}` as Href)}
            style={({ pressed }) => [
              styles.row,
              { marginLeft: chip.depth * 20 },
              pressed && styles.rowPressed,
            ]}
          >
            <RemoteImage
              url={images.get(chip.id) ?? null}
              fallbackText={name}
              style={styles.image}
            />
            <View style={styles.rowBody}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.meta}>{locale === 'ne' ? chip.nameEn : chip.nameNe}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.cream },
  body: {
    padding: 16,
    gap: 12,
    paddingBottom: 32,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  row: {
    minHeight: TOUCH_TARGET + 24,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.hairline,
    borderRadius: 18,
    padding: 14,
  },
  rowPressed: { opacity: 0.85 },
  image: { width: 64, height: 64, borderRadius: 14 },
  rowBody: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '700', color: theme.ink },
  meta: { fontSize: 13, color: theme.muted },
  chevron: { fontSize: 24, color: theme.muted },
});
