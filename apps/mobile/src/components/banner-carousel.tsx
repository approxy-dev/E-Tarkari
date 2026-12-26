import { useRef, useState } from 'react';
import {
  FlatList,
  Linking,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Text } from './text';
import { useApp } from '../lib/app-provider';
import {
  bannerRoute,
  localizedName,
  nextBannerIndex,
  previousBannerIndex,
  type BannerRoute,
  type PublicBanner,
} from '../lib/discovery';
import { bannerSlideHeight, contentInnerWidth } from '../lib/responsive';
import { theme, TOUCH_TARGET } from '../lib/theme';
import { RemoteImage } from './discovery-ui';

/**
 * Banner carousel (T10.03): server-filtered active banners in API
 * order, swipeable with prev/next + dots (fully operable without
 * swiping). Tap handling per link type is the pure `bannerRoute`
 * decision: internal routes via the caller's navigator, external
 * https via Linking, malformed targets are not links at all.
 */
export function BannerCarousel({
  banners,
  onRoute,
}: {
  banners: PublicBanner[];
  onRoute: (route: Exclude<BannerRoute, { kind: 'none' } | { kind: 'external' }>) => void;
}) {
  const { t, locale } = useApp();
  const { width } = useWindowDimensions();
  // Measure the actual container: the content column is capped and
  // centred on tablets, so window width alone would overflow it.
  // The window-derived value is only the first-frame estimate.
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const slideWidth = Math.max(200, measuredWidth ?? contentInnerWidth(width));
  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0 && next !== measuredWidth) setMeasuredWidth(next);
  };
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<PublicBanner>>(null);

  if (banners.length === 0) return null;
  const active = Math.min(index, banners.length - 1);

  const goTo = (next: number) => {
    setIndex(next);
    listRef.current?.scrollToIndex({ index: next, animated: true });
  };

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / slideWidth);
    if (next !== index && next >= 0 && next < banners.length) setIndex(next);
  };

  const open = (banner: PublicBanner) => {
    const route = bannerRoute(banner);
    if (route.kind === 'none') return;
    if (route.kind === 'external') {
      void Linking.openURL(route.url).catch(() => undefined);
      return;
    }
    onRoute(route);
  };

  return (
    <View accessibilityLabel={t('web.home.bannersLabel')} onLayout={onLayout}>
      <FlatList
        ref={listRef}
        data={banners}
        keyExtractor={(banner) => banner.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        getItemLayout={(_, itemIndex) => ({
          length: slideWidth,
          offset: slideWidth * itemIndex,
          index: itemIndex,
        })}
        renderItem={({ item: banner, index: slideIndex }) => {
          const title = localizedName(banner.titleEn, banner.titleNe, locale);
          const route = bannerRoute(banner);
          const slideLabel = t('web.home.bannerSlide', {
            index: slideIndex + 1,
            total: banners.length,
            title,
          });
          const content = (
            <>
              <RemoteImage
                url={banner.imageUrl}
                fallbackText={title}
                style={{ width: slideWidth, height: bannerSlideHeight(slideWidth) }}
              />
              <Text style={styles.slideTitle} numberOfLines={2}>
                {title}
              </Text>
            </>
          );
          if (route.kind === 'none') {
            return (
              <View style={[styles.slide, { width: slideWidth }]} accessibilityLabel={slideLabel}>
                {content}
              </View>
            );
          }
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                route.kind === 'external'
                  ? t('web.home.opensNewTab', { title: slideLabel })
                  : slideLabel
              }
              onPress={() => open(banner)}
              style={[styles.slide, { width: slideWidth }]}
            >
              {content}
            </Pressable>
          );
        }}
      />
      {banners.length > 1 ? (
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.home.previousBanner')}
            onPress={() => goTo(previousBannerIndex(active, banners.length))}
            style={styles.controlButton}
          >
            <Text style={styles.controlText} maxFontSizeMultiplier={1.2}>
              ‹
            </Text>
          </Pressable>
          <View style={styles.dots}>
            {banners.map((banner, dotIndex) => (
              <Pressable
                key={banner.id}
                accessibilityRole="button"
                accessibilityLabel={t('web.home.goToBanner', {
                  index: dotIndex + 1,
                  total: banners.length,
                })}
                accessibilityState={{ selected: dotIndex === active }}
                onPress={() => goTo(dotIndex)}
                style={styles.dotButton}
              >
                <View style={[styles.dot, dotIndex === active && styles.dotActive]} />
              </Pressable>
            ))}
          </View>
          <Text style={styles.position}>
            {t('mobile.bannerPosition', { index: active + 1, total: banners.length })}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('web.home.nextBanner')}
            onPress={() => goTo(nextBannerIndex(active, banners.length))}
            style={styles.controlButton}
          >
            <Text style={styles.controlText} maxFontSizeMultiplier={1.2}>
              ›
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slide: {
    backgroundColor: theme.deep,
    borderRadius: 16,
    overflow: 'hidden',
  },
  slideTitle: {
    color: theme.onPrimary,
    fontSize: 18,
    fontWeight: '700',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  controlButton: {
    minWidth: TOUCH_TARGET,
    minHeight: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlText: { fontSize: 28, color: theme.primary, fontWeight: '700' },
  // Dots shrink (prev/next stay full-size) so many banners
  // cannot push the controls off a 320pt screen.
  dots: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  dotButton: {
    flexShrink: 1,
    minWidth: 20,
    minHeight: TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.border },
  dotActive: { backgroundColor: theme.primary },
  position: { fontSize: 14, color: theme.muted },
});
