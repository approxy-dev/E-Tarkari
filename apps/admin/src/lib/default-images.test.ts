import { describe, expect, it } from 'vitest';
import { filterDefaultImages, resolveImageUrl, type DefaultImage } from './default-images';

const images: DefaultImage[] = [
  {
    slug: 'tomato',
    kind: 'products',
    nameEn: 'Tomato',
    nameNe: 'गोलभेडा',
    keywords: ['golbheda', 'tamatar', 'tomato'],
    url: '/api/v1/default-images/products/tomato.webp',
  },
  {
    slug: 'potato',
    kind: 'products',
    nameEn: 'Potato',
    nameNe: 'आलु',
    keywords: ['aalu', 'alu', 'potato'],
    url: '/api/v1/default-images/products/potato.webp',
  },
];

describe('filterDefaultImages', () => {
  it('matches English, Nepali and romanized names', () => {
    expect(filterDefaultImages(images, 'tomato').map((i) => i.slug)).toEqual(['tomato']);
    expect(filterDefaultImages(images, 'गोलभेडा').map((i) => i.slug)).toEqual(['tomato']);
    expect(filterDefaultImages(images, 'golbheda').map((i) => i.slug)).toEqual(['tomato']);
    expect(filterDefaultImages(images, 'aalu').map((i) => i.slug)).toEqual(['potato']);
    expect(filterDefaultImages(images, '')).toHaveLength(2);
    expect(filterDefaultImages(images, 'dragon')).toHaveLength(0);
  });
});

describe('resolveImageUrl', () => {
  it('prefixes API-relative default paths with the API origin', () => {
    expect(
      resolveImageUrl('/api/v1/default-images/products/tomato.webp', 'http://localhost:4000'),
    ).toBe('http://localhost:4000/api/v1/default-images/products/tomato.webp');
  });

  it('passes absolute and object URLs through, null stays null', () => {
    expect(resolveImageUrl('https://cdn.example/x.webp', 'http://a')).toBe(
      'https://cdn.example/x.webp',
    );
    expect(resolveImageUrl('blob:http://localhost/1', 'http://a')).toBe('blob:http://localhost/1');
    expect(resolveImageUrl(null, 'http://a')).toBeNull();
  });
});
