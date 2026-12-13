import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateProductBodySchema,
  MAX_EXTRA_PRODUCT_IMAGES,
  MAX_PRODUCT_ATTRIBUTES,
  ProductListQuerySchema,
  UpdateProductBodySchema,
} from './products.schema.js';

/**
 * The T3.06 request contracts, at the pipe the controller actually
 * uses: bilingual names required, the `base_unit` enum, image caps
 * and duplicate refusal, flat scalar attributes, `baseUnit`
 * immutability on PATCH, and the list query's boolean spelling.
 */

function parse<T>(schema: Parameters<typeof ZodValidationPipe<T>>[0], body: unknown): T {
  return new ZodValidationPipe(schema).transform(body);
}

function fieldsOf(schema: Parameters<typeof ZodValidationPipe>[0], body: unknown) {
  try {
    parse(schema, body);
  } catch (error) {
    const appError = error as { code?: string; statusCode?: number; params?: unknown };
    expect(appError.code).toBe('VALIDATION_ERROR');
    expect(appError.statusCode).toBe(422);
    return (appError.params as { fields: Array<{ field: string; rule: string }> }).fields;
  }
  throw new Error('expected validation to fail');
}

const CREATE = { nameEn: 'Tomato', nameNe: 'गोलभेडा', baseUnit: 'kg' };

describe('CreateProductBodySchema', () => {
  it('accepts the minimal bilingual product and trims names', () => {
    expect(parse(CreateProductBodySchema, { ...CREATE, nameEn: '  Tomato ' })).toEqual({
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      baseUnit: 'kg',
    });
  });

  it('requires both names and a known base unit', () => {
    expect(fieldsOf(CreateProductBodySchema, { nameEn: 'Tomato', baseUnit: 'kg' })).toContainEqual({
      field: 'nameNe',
      rule: 'required',
    });
    expect(fieldsOf(CreateProductBodySchema, { nameNe: 'गोलभेडा', baseUnit: 'kg' })).toContainEqual({
      field: 'nameEn',
      rule: 'required',
    });
    expect(fieldsOf(CreateProductBodySchema, { ...CREATE, baseUnit: 'crate' })).toContainEqual({
      field: 'baseUnit',
      rule: 'not_allowed',
    });
    for (const baseUnit of ['kg', 'g', 'piece', 'dozen', 'bunch', 'litre', 'pack']) {
      expect(parse(CreateProductBodySchema, { ...CREATE, baseUnit }).baseUnit).toBe(baseUnit);
    }
  });

  it('refuses unknown fields, including a smuggled variant or price', () => {
    const fields = fieldsOf(CreateProductBodySchema, { ...CREATE, price: '100' });
    expect(fields[0]?.rule).toContain('unknown_field');
  });

  it('caps extra images and refuses duplicates or repeating the main image', () => {
    const extras = Array.from(
      { length: MAX_EXTRA_PRODUCT_IMAGES + 1 },
      (_, i) => `product_image/${i}.png`,
    );
    expect(
      fieldsOf(CreateProductBodySchema, { ...CREATE, extraImageFileKeys: extras }),
    ).toContainEqual({ field: 'extraImageFileKeys', rule: `max_${MAX_EXTRA_PRODUCT_IMAGES}` });

    expect(
      fieldsOf(CreateProductBodySchema, {
        ...CREATE,
        extraImageFileKeys: ['product_image/a.png', 'product_image/a.png'],
      }),
    ).toContainEqual({ field: 'extraImageFileKeys', rule: 'duplicate_image' });

    expect(
      fieldsOf(CreateProductBodySchema, {
        ...CREATE,
        imageFileKey: 'product_image/a.png',
        extraImageFileKeys: ['product_image/a.png'],
      }),
    ).toContainEqual({ field: 'extraImageFileKeys', rule: 'duplicate_image' });
  });

  it('keeps attributes a flat scalar map with a key cap', () => {
    expect(
      parse(CreateProductBodySchema, {
        ...CREATE,
        attributes: { brand: 'Local', grade: 1, organic: true, note: null },
      }).attributes,
    ).toEqual({ brand: 'Local', grade: 1, organic: true, note: null });

    expect(
      fieldsOf(CreateProductBodySchema, { ...CREATE, attributes: { nested: { a: 1 } } }).length,
    ).toBeGreaterThan(0);

    const many = Object.fromEntries(
      Array.from({ length: MAX_PRODUCT_ATTRIBUTES + 1 }, (_, i) => [`k${i}`, 'v']),
    );
    expect(fieldsOf(CreateProductBodySchema, { ...CREATE, attributes: many })).toContainEqual({
      field: 'attributes',
      rule: 'too_many_attributes',
    });
  });

  it('bounds freshness and policy numbers', () => {
    expect(fieldsOf(CreateProductBodySchema, { ...CREATE, shelfLifeDays: -1 })).toContainEqual({
      field: 'shelfLifeDays',
      rule: 'min_0',
    });
    expect(
      fieldsOf(CreateProductBodySchema, { ...CREATE, returnWindowHours: 8761 }),
    ).toContainEqual({ field: 'returnWindowHours', rule: 'max_8760' });
    expect(fieldsOf(CreateProductBodySchema, { ...CREATE, sortOrder: -1 })).toContainEqual({
      field: 'sortOrder',
      rule: 'min_0',
    });
  });
});

describe('UpdateProductBodySchema', () => {
  it('requires at least one field and refuses baseUnit (immutable)', () => {
    expect(fieldsOf(UpdateProductBodySchema, {})).toContainEqual({
      field: '(body)',
      rule: 'required',
    });
    const fields = fieldsOf(UpdateProductBodySchema, { baseUnit: 'g' });
    expect(fields[0]?.rule).toContain('unknown_field');
  });

  it('accepts the isActive toggle and image clearing spellings', () => {
    expect(parse(UpdateProductBodySchema, { isActive: false })).toEqual({ isActive: false });
    expect(parse(UpdateProductBodySchema, { imageFileKey: null, extraImageFileKeys: [] })).toEqual({
      imageFileKey: null,
      extraImageFileKeys: [],
    });
    expect(parse(UpdateProductBodySchema, { categoryId: null })).toEqual({ categoryId: null });
  });
});

describe('ProductListQuerySchema', () => {
  it('parses filters and the includeInactive boolean spelling exactly', () => {
    const categoryId = '11111111-1111-4111-8111-111111111111';
    expect(
      parse(ProductListQuerySchema, { categoryId, q: ' golbheda ', includeInactive: 'true' }),
    ).toEqual({ categoryId, q: 'golbheda', includeInactive: true });
    // 'false' must mean false — a coerced boolean would read it as true.
    expect(parse(ProductListQuerySchema, { includeInactive: 'false' })).toEqual({
      includeInactive: false,
    });
    expect(fieldsOf(ProductListQuerySchema, { includeInactive: 'yes' }).length).toBeGreaterThan(0);
    expect(fieldsOf(ProductListQuerySchema, { categoryId: 'banana' }).length).toBeGreaterThan(0);
    expect(fieldsOf(ProductListQuerySchema, { q: '   ' }).length).toBeGreaterThan(0);
  });
});
