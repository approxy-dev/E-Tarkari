import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mergeImageSelection } from './default-image-selection.js';
import {
  DEFAULT_IMAGES,
  defaultImageSlugOf,
  findDefaultImage,
  findDefaultImageFile,
} from './default-images.manifest.js';
import {
  DEFAULT_IMAGES_MANIFEST_CACHE_CONTROL,
  DefaultImagesController,
} from './default-images.module.js';
import { DefaultImagesService } from './default-images.service.js';

const assetsRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'assets',
  'default-images',
);

describe('default-image manifest', () => {
  it('ships 27 product, 8 category and 3 store images, each file present', () => {
    expect(DEFAULT_IMAGES.filter((i) => i.kind === 'products')).toHaveLength(27);
    expect(DEFAULT_IMAGES.filter((i) => i.kind === 'categories')).toHaveLength(8);
    expect(DEFAULT_IMAGES.filter((i) => i.kind === 'store')).toHaveLength(3);
    for (const image of DEFAULT_IMAGES) {
      const file = path.join(assetsRoot, image.kind, `${image.slug}.webp`);
      expect(existsSync(file), file).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(1_000);
      expect(statSync(file).size).toBeLessThan(200_000);
      expect(image.url).toBe(`/api/v1/default-images/${image.kind}/${image.slug}.webp`);
      expect(image.nameNe.length).toBeGreaterThan(0);
      expect(image.keywords.length).toBeGreaterThan(0);
    }
  });

  it('finds by bare and qualified slug, rejects wrong kind and junk', () => {
    expect(findDefaultImage('products', 'tomato')?.nameEn).toBe('Tomato');
    expect(findDefaultImage('products', 'products/tomato')?.slug).toBe('tomato');
    expect(findDefaultImage('products', 'leafy-greens')).toBeNull();
    expect(findDefaultImage('products', '../tomato')).toBeNull();
    expect(findDefaultImage('products', 'https://evil.example/tomato.webp')).toBeNull();
    expect(findDefaultImage('products', 'no-such-item')).toBeNull();
  });

  it('file lookup is an exact allowlist', () => {
    expect(findDefaultImageFile('products', 'tomato.webp')?.slug).toBe('tomato');
    expect(findDefaultImageFile('products', 'tomato.png')).toBeNull();
    expect(findDefaultImageFile('products', '..%2Ftomato.webp')).toBeNull();
    expect(findDefaultImageFile('etc', 'passwd.webp')).toBeNull();
  });

  it('slugOf round-trips stored defaults only', () => {
    expect(defaultImageSlugOf('/api/v1/default-images/products/tomato.webp')).toBe('tomato');
    expect(defaultImageSlugOf('product_image/abc.webp')).toBeNull();
    expect(defaultImageSlugOf(null)).toBeNull();
  });
});

describe('mergeImageSelection', () => {
  const base = { kind: 'products' as const, defaultField: 'defaultImage' };

  it('stores the relative path for a valid default', () => {
    expect(mergeImageSelection({ ...base, fileKey: undefined, defaultImage: 'tomato' })).toBe(
      '/api/v1/default-images/products/tomato.webp',
    );
  });

  it('rejects unknown slug and fileKey+default together', () => {
    expect(() =>
      mergeImageSelection({ ...base, fileKey: undefined, defaultImage: 'dragon-fruit' }),
    ).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() =>
      mergeImageSelection({ ...base, fileKey: 'product_image/x.webp', defaultImage: 'tomato' }),
    ).toThrowError(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });

  it('passes fileKey through; null default clears; absent is undefined', () => {
    expect(
      mergeImageSelection({ ...base, fileKey: 'product_image/x.webp', defaultImage: undefined }),
    ).toBe('product_image/x.webp');
    expect(mergeImageSelection({ ...base, fileKey: undefined, defaultImage: null })).toBeNull();
    expect(
      mergeImageSelection({ ...base, fileKey: undefined, defaultImage: undefined }),
    ).toBeUndefined();
  });
});

describe('DefaultImagesService', () => {
  const service = new DefaultImagesService();

  it('lists all or one kind', () => {
    expect(service.list().items).toHaveLength(38);
    expect(service.list('store').items.map((i) => i.slug)).toContain('store-banner');
    expect(service.list('bogus').items).toHaveLength(0);
  });

  it('streams an allowlisted file and 404s everything else', async () => {
    const file = service.file('products', 'tomato.webp');
    expect(file.fileName).toBe('tomato.webp');
    expect(file.sizeBytes).toBeGreaterThan(1_000);
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream) chunks.push(chunk as Buffer);
    // WebP magic: RIFF....WEBP
    expect(Buffer.concat(chunks).subarray(0, 4).toString()).toBe('RIFF');
    expect(() => service.file('products', '..%2F..%2Fpackage.json')).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(() => service.file('products', 'nope.webp')).toThrowError(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });
});

describe('DefaultImagesController cache headers', () => {
  it('manifest is publicly cacheable for an hour with SWR', () => {
    expect(DEFAULT_IMAGES_MANIFEST_CACHE_CONTROL).toBe(
      'public, max-age=3600, stale-while-revalidate=86400',
    );
    // The @Header decorator metadata Nest stamps on the response.
    const headers = Reflect.getMetadata('__headers__', DefaultImagesController.prototype.list) as
      Array<{ name: string; value: string }> | undefined;
    expect(headers).toContainEqual({
      name: 'Cache-Control',
      value: DEFAULT_IMAGES_MANIFEST_CACHE_CONTROL,
    });
  });
});
