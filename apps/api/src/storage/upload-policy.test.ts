import { describe, expect, it } from 'vitest';
import {
  assertDeclaredUpload,
  generateStorageKey,
  isPublicPurpose,
  parseStorageKey,
  sniffContentType,
  UPLOAD_POLICY,
  UPLOAD_PURPOSES,
} from './upload-policy.js';

/**
 * The upload policy (T3.02): audiences, caps, key shape and magic
 * bytes. These numbers are the contract clients build against, so
 * they are pinned exactly rather than derived from the constants.
 */

const MIB = 1024 * 1024;

describe('UPLOAD_POLICY', () => {
  it('covers exactly the seven purposes, five public and two private', () => {
    expect([...UPLOAD_PURPOSES].sort()).toEqual(
      [
        'banner_image',
        'category_image',
        'product_image',
        'return_photo',
        'rider_document',
        'store_banner',
        'store_logo',
      ].sort(),
    );
    for (const purpose of [
      'store_logo',
      'store_banner',
      'product_image',
      'category_image',
      'banner_image',
    ] as const) {
      expect(isPublicPurpose(purpose), purpose).toBe(true);
    }
    expect(isPublicPurpose('rider_document')).toBe(false);
    expect(isPublicPurpose('return_photo')).toBe(false);
  });

  it('caps images and return photos at 5 MiB, rider documents at 10 MiB with PDF', () => {
    for (const purpose of UPLOAD_PURPOSES) {
      const policy = UPLOAD_POLICY[purpose];
      if (purpose === 'rider_document') {
        expect(policy.maxSizeBytes).toBe(10 * MIB);
        expect(policy.contentTypes).toContain('application/pdf');
      } else {
        expect(policy.maxSizeBytes, purpose).toBe(5 * MIB);
        expect(policy.contentTypes, purpose).not.toContain('application/pdf');
      }
      expect(policy.contentTypes).toEqual(
        expect.arrayContaining(['image/jpeg', 'image/png', 'image/webp']),
      );
    }
  });
});

describe('assertDeclaredUpload', () => {
  it('accepts at-cap declarations', () => {
    expect(() => assertDeclaredUpload('product_image', 'image/png', 5 * MIB)).not.toThrow();
    expect(() => assertDeclaredUpload('rider_document', 'application/pdf', 10 * MIB)).not.toThrow();
  });

  it('refuses one byte over the cap with a 422 naming sizeBytes', () => {
    try {
      assertDeclaredUpload('product_image', 'image/png', 5 * MIB + 1);
      expect.unreachable();
    } catch (error) {
      const appError = error as { statusCode: number; params: unknown };
      expect(appError.statusCode).toBe(422);
      expect(appError.params).toEqual({ fields: [{ field: 'sizeBytes', rule: 'too_big' }] });
    }
  });

  it('refuses PDF for image purposes and unknown types everywhere', () => {
    expect(() => assertDeclaredUpload('return_photo', 'application/pdf', 100)).toThrow();
    expect(() => assertDeclaredUpload('rider_document', 'image/gif', 100)).toThrow();
    expect(() => assertDeclaredUpload('store_logo', 'text/html', 100)).toThrow();
  });

  it('refuses zero, negative and fractional sizes', () => {
    expect(() => assertDeclaredUpload('product_image', 'image/png', 0)).toThrow();
    expect(() => assertDeclaredUpload('product_image', 'image/png', -1)).toThrow();
    expect(() => assertDeclaredUpload('product_image', 'image/png', 1.5)).toThrow();
  });
});

describe('storage keys', () => {
  it('generates <purpose>/<uuid>.<ext> from the content type, never a filename', () => {
    const key = generateStorageKey(
      'rider_document',
      'application/pdf',
      '0f8fad5b-d9cb-469f-a165-70867728950e',
    );
    expect(key).toBe('rider_document/0f8fad5b-d9cb-469f-a165-70867728950e.pdf');
    expect(generateStorageKey('store_logo', 'image/jpeg')).toMatch(
      /^store_logo\/[0-9a-f-]{36}\.jpg$/,
    );
  });

  it('parses minted keys and refuses traversal, absolutes and foreign shapes', () => {
    expect(parseStorageKey('product_image/0f8fad5b-d9cb-469f-a165-70867728950e.webp')).toEqual({
      purpose: 'product_image',
      fileName: '0f8fad5b-d9cb-469f-a165-70867728950e.webp',
      extension: 'webp',
    });
    for (const hostile of [
      '../etc/passwd',
      'product_image/../../etc/passwd',
      '/etc/passwd',
      'product_image/0f8fad5b-d9cb-469f-a165-70867728950e.html',
      'avatar/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
      'product_image/not-a-uuid.jpg',
      'PRODUCT_IMAGE/0f8fad5b-d9cb-469f-a165-70867728950e.jpg',
      'product_image/0F8FAD5B-D9CB-469F-A165-70867728950E.jpg',
      'product_image/0f8fad5b-d9cb-469f-a165-70867728950e.jpg/extra',
      '',
    ]) {
      expect(parseStorageKey(hostile), hostile).toBeNull();
    }
  });
});

describe('sniffContentType', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const webp = Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP', 'ascii'),
  ]);
  const pdf = Buffer.from('%PDF-1.7\n', 'ascii');
  const html = Buffer.from('<script>alert(1)</script>', 'ascii');

  it('accepts each signature for its declared type', () => {
    expect(sniffContentType(jpeg, 'image/jpeg')).toBe(true);
    expect(sniffContentType(png, 'image/png')).toBe(true);
    expect(sniffContentType(webp, 'image/webp')).toBe(true);
    expect(sniffContentType(pdf, 'application/pdf')).toBe(true);
  });

  it('refuses mismatched, script and truncated heads', () => {
    expect(sniffContentType(png, 'image/jpeg')).toBe(false);
    expect(sniffContentType(html, 'image/png')).toBe(false);
    expect(sniffContentType(html, 'application/pdf')).toBe(false);
    expect(sniffContentType(Buffer.from([0xff, 0xd8]), 'image/jpeg')).toBe(false);
    expect(sniffContentType(Buffer.alloc(0), 'image/png')).toBe(false);
    // RIFF container that is not WebP (e.g. WAV).
    const wav = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.alloc(4),
      Buffer.from('WAVE', 'ascii'),
    ]);
    expect(sniffContentType(wav, 'image/webp')).toBe(false);
  });
});
