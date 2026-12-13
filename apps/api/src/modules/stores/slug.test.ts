import { describe, expect, it } from 'vitest';
import { MAX_SLUG_LENGTH, slugCandidate, slugifyCategoryName, slugifyStoreName } from './slug.js';

/**
 * Slug derivation (T3.03): ASCII folding, the documented
 * no-transliteration fallback, reserved words and suffix candidates.
 */

describe('slugifyStoreName', () => {
  it('lowercases and hyphenates', () => {
    expect(slugifyStoreName('Fresh Tarkari Dhangadhi')).toBe('fresh-tarkari-dhangadhi');
  });

  it('collapses punctuation runs and trims hyphens', () => {
    expect(slugifyStoreName('  Green & Fresh -- Vegetables!! ')).toBe('green-fresh-vegetables');
    expect(slugifyStoreName("Ram's Pasal")).toBe('ram-s-pasal');
  });

  it('folds Latin diacritics to ASCII', () => {
    expect(slugifyStoreName('Café Pasal')).toBe('cafe-pasal');
  });

  it('keeps digits', () => {
    expect(slugifyStoreName('Store 24 Seven')).toBe('store-24-seven');
  });

  it('falls back to "store" when nothing ASCII survives (no transliteration)', () => {
    expect(slugifyStoreName('ताजा तरकारी')).toBe('store');
    expect(slugifyStoreName('!!!')).toBe('store');
    expect(slugifyStoreName('Ab')).toBe('store');
  });

  it('never hands out a reserved word', () => {
    expect(slugifyStoreName('Mine')).toBe('mine-store');
    expect(slugifyStoreName('Admin')).toBe('admin-store');
  });

  it('truncates long names without a trailing hyphen', () => {
    const slug = slugifyStoreName(`${'a'.repeat(79)} bbbb`);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('slugifyCategoryName', () => {
  it('derives like the store slug, with the category fallback', () => {
    expect(slugifyCategoryName('Gourds & Squash')).toBe('gourds-squash');
    expect(slugifyCategoryName('तरकारी')).toBe('category');
    expect(slugifyCategoryName('Admin')).toBe('admin-category');
  });
});

describe('slugCandidate', () => {
  it('walks base, base-2, base-3', () => {
    expect(slugCandidate('fresh-pasal', 1)).toBe('fresh-pasal');
    expect(slugCandidate('fresh-pasal', 2)).toBe('fresh-pasal-2');
    expect(slugCandidate('fresh-pasal', 3)).toBe('fresh-pasal-3');
  });

  it('shortens the base so the suffixed slug still fits', () => {
    const candidate = slugCandidate('a'.repeat(MAX_SLUG_LENGTH), 12);
    expect(candidate.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(candidate.endsWith('-12')).toBe(true);
  });
});
