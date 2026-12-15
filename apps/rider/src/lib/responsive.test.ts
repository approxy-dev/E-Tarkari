import { describe, expect, it } from 'vitest';
import {
  bannerSlideHeight,
  categoryColumns,
  contentInnerWidth,
  gridTileWidth,
  tabLabelFontSize,
  CATEGORY_GRID_GAP,
} from './responsive';
import { CONTENT_MAX_WIDTH } from './theme';

/**
 * Responsive layout decisions: 320pt phones, tablet/foldable
 * widths, and the capped centred content column.
 */
describe('contentInnerWidth', () => {
  it('subtracts page padding on phones', () => {
    expect(contentInnerWidth(320)).toBe(280);
    expect(contentInnerWidth(390)).toBe(350);
  });

  it('caps at the content max width on tablets', () => {
    expect(contentInnerWidth(768)).toBe(CONTENT_MAX_WIDTH - 40);
    expect(contentInnerWidth(1024)).toBe(CONTENT_MAX_WIDTH - 40);
    expect(contentInnerWidth(1366)).toBe(CONTENT_MAX_WIDTH - 40);
  });

  it('never goes negative on degenerate widths', () => {
    expect(contentInnerWidth(0)).toBe(0);
    expect(contentInnerWidth(30)).toBe(0);
  });
});

describe('categoryColumns / gridTileWidth', () => {
  it('fits three columns at 320pt instead of wrapping to two', () => {
    const inner = contentInnerWidth(320);
    const columns = categoryColumns(inner);
    expect(columns).toBe(3);
    const tile = gridTileWidth(inner, columns, CATEGORY_GRID_GAP);
    expect(tile * columns + CATEGORY_GRID_GAP * (columns - 1)).toBeCloseTo(inner);
    expect(tile).toBeGreaterThanOrEqual(80);
  });

  it('keeps three columns on common phone widths', () => {
    expect(categoryColumns(contentInnerWidth(360))).toBe(3);
    expect(categoryColumns(contentInnerWidth(390))).toBe(3);
    expect(categoryColumns(contentInnerWidth(430))).toBe(4);
  });

  it('adds columns up to six inside the capped tablet column', () => {
    expect(categoryColumns(contentInnerWidth(768))).toBe(6);
    expect(categoryColumns(contentInnerWidth(1024))).toBe(6);
  });

  it('drops columns on foldable-cover widths instead of squeezing', () => {
    expect(categoryColumns(contentInnerWidth(280))).toBe(2);
    expect(categoryColumns(120)).toBe(1);
    expect(gridTileWidth(120, 1, CATEGORY_GRID_GAP)).toBe(120);
  });

  it('every full row exactly fills the inner width', () => {
    for (const windowWidth of [280, 320, 360, 390, 430, 600, 768, 1024]) {
      const inner = contentInnerWidth(windowWidth);
      const columns = categoryColumns(inner);
      const tile = gridTileWidth(inner, columns, CATEGORY_GRID_GAP);
      expect(tile * columns + CATEGORY_GRID_GAP * (columns - 1)).toBeCloseTo(inner);
      expect(tile).toBeGreaterThan(0);
    }
  });
});

describe('tabLabelFontSize', () => {
  it('shrinks six customer tab labels on narrow phones', () => {
    expect(tabLabelFontSize(320, 6)).toBe(12);
    expect(tabLabelFontSize(360, 6)).toBe(13);
    expect(tabLabelFontSize(390, 6)).toBe(13);
    expect(tabLabelFontSize(430, 6)).toBe(14);
  });

  it('keeps three rider tabs at full size even at 320pt', () => {
    expect(tabLabelFontSize(320, 3)).toBe(14);
  });

  it('keeps full size on tablets', () => {
    expect(tabLabelFontSize(768, 6)).toBe(14);
    expect(tabLabelFontSize(1024, 6)).toBe(14);
  });
});

describe('bannerSlideHeight', () => {
  it('matches the old 160pt height on a typical phone slide', () => {
    expect(bannerSlideHeight(350)).toBe(161);
  });

  it('clamps at both ends', () => {
    expect(bannerSlideHeight(240)).toBe(140);
    expect(bannerSlideHeight(600)).toBe(240);
    expect(bannerSlideHeight(728)).toBe(240);
  });
});
