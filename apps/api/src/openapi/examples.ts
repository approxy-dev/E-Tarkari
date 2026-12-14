import { API_ERROR_STATUS, ERROR_CODES, type ErrorCode } from '@etarkari/shared/constants';
import type { OpenApiDocument } from './build.js';

/**
 * Illustrative examples for every operation (T7.10).
 *
 * The schemas already carry property-level `example` values where a human
 * picked one; what no operation had was a whole-body example a client
 * developer can paste into a request or compare a response against.
 * Hand-writing 221 of them would rot on the next schema change, so they
 * are generated from the same document the schemas produced:
 *
 * - a schema's own `example` always wins (human-picked beats generated);
 * - enums take their first value, patterns are satisfied from a candidate
 *   list, formats get canonical placeholders (the all-zero UUID, a fixed
 *   timestamp), and property names steer the rest (`phone` looks like a
 *   Nepali mobile, `*Ne` fields are Nepali, money strings carry two
 *   decimals);
 * - request examples contain required fields only — a minimal body that
 *   validates — while response examples show every property, so the full
 *   shape is visible in one place;
 * - error examples are the real envelope with the code the response
 *   description names (checked against `API_ERROR_STATUS`, so the example
 *   status and code cannot disagree).
 *
 * Every generated example is labelled illustrative in its summary: the
 * values are placeholders, never real data, and secrets/tokens are
 * spelled `example-not-a-real-…` so nothing here can be mistaken for a
 * credential. `examples.test.ts` asserts coverage (every operation has a
 * summary, a description, and an example for every JSON body) and that
 * each example satisfies its schema's structural rules, so a new route
 * without examples — or a schema change that invalidates one — fails the
 * suite instead of drifting.
 */

type JsonObject = Record<string, unknown>;

const EXAMPLE_SUMMARY =
  'Illustrative example generated from the schema; values are placeholders, not real data';

const PLACEHOLDER_UUID = '00000000-0000-4000-8000-000000000000';
const PLACEHOLDER_TIMESTAMP = '2026-12-14T00:00:00.000Z';
const PLACEHOLDER_DATE = '2026-12-14';

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** Property-name steered string placeholders, checked before the generic. */
function stringForName(name: string): string | undefined {
  const lower = name.toLowerCase();
  if (name.endsWith('Ne') || lower.includes('nepali')) return 'उदाहरण';
  if (lower.includes('phone')) return '+9779800000000';
  if (lower.includes('email')) return 'user@example.com';
  if (lower.includes('password')) return 'example-not-a-real-password';
  if (lower.includes('secret')) return 'example-not-a-real-secret';
  if (lower.includes('token')) return 'example-not-a-real-token';
  if (lower.includes('otpauth')) return 'otpauth://totp/E-Tarkari:user@example.com?secret=EXAMPLE';
  if (lower.includes('url') || lower.endsWith('uri')) return 'https://example.com/example';
  if (lower.includes('slug')) return 'example-store';
  if (lower.includes('version') || lower === 'android' || lower === 'ios') return '1.0.0';
  if (lower.includes('filekey') || lower.endsWith('key')) return 'example/file-key';
  if (lower.includes('name')) return 'Example';
  if (lower.includes('title')) return 'Example title';
  if (lower.includes('description') || lower.includes('reason') || lower.includes('note')) {
    return 'Example text.';
  }
  if (lower.includes('address') || lower.includes('landmark')) return 'Example address, Dhangadhi';
  if (lower.includes('city')) return 'Dhangadhi';
  if (lower.includes('code')) return 'EXAMPLE';
  if (lower === 'id' || lower.endsWith('id')) return PLACEHOLDER_UUID;
  // Timestamps and dates cross the wire as ISO strings without a
  // `format` in most schemas; the name is the only signal.
  if (lower.endsWith('at') || lower.endsWith('for') || lower.includes('timestamp')) {
    return PLACEHOLDER_TIMESTAMP;
  }
  if (lower.endsWith('date') || lower.endsWith('expiry') || lower === 'day') {
    return PLACEHOLDER_DATE;
  }
  if (lower.includes('cursor')) return 'example-cursor';
  if (lower.includes('ordernumber')) return '100001';
  if (lower.includes('masked')) return '******0000';
  if (
    lower.includes('quantity') ||
    lower.includes('qty') ||
    lower.includes('units') ||
    lower.includes('weight') ||
    lower.includes('threshold')
  ) {
    return '1.000';
  }
  if (
    lower.includes('amount') ||
    lower.includes('price') ||
    lower.includes('total') ||
    lower.includes('fee') ||
    lower.includes('discount') ||
    lower.includes('subtotal') ||
    lower.includes('mrp') ||
    lower.includes('bonus') ||
    lower.includes('balance') ||
    lower.includes('rate') ||
    lower.includes('avg') ||
    lower === 'value' ||
    lower.includes('above') ||
    lower.includes('revenue') ||
    lower.includes('earnings') ||
    lower.includes('outstanding') ||
    ['cod', 'wallet', 'esewa', 'khalti'].includes(lower)
  ) {
    return '100.00';
  }
  if (lower.includes('district') || lower.includes('municipality') || lower.includes('ward')) {
    return 'Example';
  }
  if (lower.includes('instruction') || lower.includes('comment') || lower.includes('message')) {
    return 'Example text.';
  }
  if (lower.startsWith('period') || lower === 'from' || lower === 'to') return PLACEHOLDER_DATE;
  if (lower.endsWith('time')) return '08:00';
  if (lower === 'sku') return 'EXAMPLE-SKU';
  if (lower.includes('reference') || lower.includes('registration') || lower.includes('vehicle')) {
    return 'EXAMPLE-0001';
  }
  return undefined;
}

/** Candidates tried, in order, when a pattern constrains the string. */
const PATTERN_CANDIDATES = [
  '100.00',
  '1.000',
  '2026-12-14',
  'example-1',
  'example/file-key',
  'EXAMPLE1',
  '000000',
  '0000',
  'example',
];

function fitLength(value: string, schema: JsonObject): string {
  const min = typeof schema.minLength === 'number' ? schema.minLength : 0;
  const max = typeof schema.maxLength === 'number' ? schema.maxLength : undefined;
  let result = value;
  while (result.length < min) result += 'x';
  if (max !== undefined && result.length > max) result = result.slice(0, max);
  return result;
}

function stringExample(schema: JsonObject, name: string): string {
  if (schema.format === 'uuid') return PLACEHOLDER_UUID;
  if (schema.format === 'date-time') return PLACEHOLDER_TIMESTAMP;
  if (schema.format === 'date') return PLACEHOLDER_DATE;
  if (schema.format === 'email') return 'user@example.com';
  if (schema.format === 'uri' || schema.format === 'url') return 'https://example.com/example';

  const pattern = typeof schema.pattern === 'string' ? schema.pattern : undefined;
  const steered = stringForName(name);
  if (pattern !== undefined) {
    const regex = new RegExp(pattern);
    for (const candidate of [steered, ...PATTERN_CANDIDATES]) {
      if (candidate !== undefined && regex.test(candidate)) return fitLength(candidate, schema);
    }
  }
  return fitLength(steered ?? 'example', schema);
}

function numberExample(schema: JsonObject, name: string, integer: boolean): number {
  const lower = name.toLowerCase();
  let value = integer ? 1 : 1.5;
  if (lower.includes('lat')) value = 28.7;
  else if (lower.includes('lng') || lower.includes('lon')) value = 80.6;
  else if (lower.includes('pct') || lower.includes('percent')) value = 10;
  else if (lower.includes('limit')) value = 20;
  else if (lower.includes('seconds')) value = 60;
  else if (lower.includes('rating')) value = 5;
  else if (lower.includes('price') || lower.includes('amount') || lower.includes('fee')) {
    value = integer ? 100 : 100.5;
  }
  const min = typeof schema.minimum === 'number' ? schema.minimum : undefined;
  const max = typeof schema.maximum === 'number' ? schema.maximum : undefined;
  const exclusiveMin =
    typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum : undefined;
  if (min !== undefined && value < min) value = min;
  if (exclusiveMin !== undefined && value <= exclusiveMin)
    value = exclusiveMin + (integer ? 1 : 0.5);
  if (max !== undefined && value > max) value = max;
  return integer ? Math.round(value) : value;
}

interface GenerateContext {
  components: JsonObject;
  /** `required` for request bodies, `all` for responses. */
  mode: 'required' | 'all';
  /** $refs currently being expanded, for recursive schemas. */
  stack: string[];
  depth: number;
}

function resolveRef(ref: string, components: JsonObject): JsonObject | undefined {
  const name = ref.replace('#/components/schemas/', '');
  const schema = components[name];
  return isObject(schema) ? schema : undefined;
}

/**
 * One illustrative value for a schema. Returns `undefined` only for a
 * recursive reference that cannot be expanded further; callers omit such
 * properties (or empty such arrays) rather than inventing a shape.
 */
export function exampleForSchema(
  schema: unknown,
  components: JsonObject,
  name = '',
  mode: 'required' | 'all' = 'all',
): unknown {
  return generate(schema, { components, mode, stack: [], depth: 0 }, name);
}

function generate(schema: unknown, ctx: GenerateContext, name: string): unknown {
  if (!isObject(schema) || ctx.depth > 12) return undefined;
  if (schema.example !== undefined) return clone(schema.example);
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    return clone(schema.examples[0]);
  }
  if (schema.default !== undefined && ctx.mode === 'all') return clone(schema.default);
  if (schema.const !== undefined) return clone(schema.const);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return clone(schema.enum[0]);

  if (typeof schema.$ref === 'string') {
    if (ctx.stack.includes(schema.$ref)) return undefined;
    const target = resolveRef(schema.$ref, ctx.components);
    if (!target) return undefined;
    return generate(target, { ...ctx, stack: [...ctx.stack, schema.$ref] }, name);
  }

  if (Array.isArray(schema.allOf)) {
    // A member carrying its own example (the validation-error envelope)
    // is the whole answer; otherwise merge the object members.
    for (const member of schema.allOf) {
      if (isObject(member) && member.example !== undefined) return clone(member.example);
    }
    const merged: JsonObject = {};
    let sawObject = false;
    for (const member of schema.allOf) {
      const value = generate(member, { ...ctx, depth: ctx.depth + 1 }, name);
      if (isObject(value)) {
        Object.assign(merged, value);
        sawObject = true;
      } else if (value !== undefined && !sawObject) {
        return value;
      }
    }
    return sawObject ? merged : undefined;
  }

  const variants = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : undefined;
  if (variants) {
    // Prefer the first non-null variant: the example shows the populated
    // shape, and the schema itself documents that null is possible.
    const chosen =
      variants.find((variant) => !(isObject(variant) && variant.type === 'null')) ?? variants[0];
    return generate(chosen, { ...ctx, depth: ctx.depth + 1 }, name);
  }

  const type = Array.isArray(schema.type)
    ? (schema.type.find((entry) => entry !== 'null') ?? 'null')
    : schema.type;

  switch (type) {
    case 'null':
      return null;
    case 'boolean':
      return true;
    case 'integer':
      return numberExample(schema, name, true);
    case 'number':
      return numberExample(schema, name, false);
    case 'string':
      return stringExample(schema, name);
    case 'array': {
      const minItems = typeof schema.minItems === 'number' ? schema.minItems : 1;
      const count = Math.min(Math.max(minItems, 1), 2);
      const item = generate(schema.items, { ...ctx, depth: ctx.depth + 1 }, name);
      // A recursive item (category children) truncates to an empty list,
      // which is a true shape; a fabricated partial object would not be.
      if (item === undefined) return [];
      return Array.from({ length: count }, () => clone(item));
    }
    case 'object':
    default: {
      const properties = isObject(schema.properties) ? schema.properties : {};
      const required = new Set(Array.isArray(schema.required) ? schema.required : []);
      const result: JsonObject = {};
      for (const [property, propertySchema] of Object.entries(properties)) {
        if (ctx.mode === 'required' && !required.has(property)) continue;
        const value = generate(propertySchema, { ...ctx, depth: ctx.depth + 1 }, property);
        if (value !== undefined) result[property] = value;
        else if (required.has(property)) result[property] = null;
      }
      return result;
    }
  }
}

/** The error-envelope example for one non-2xx response. */
function errorExample(status: string, description: string): JsonObject {
  const statusCode = Number(status);
  const named = [...description.matchAll(/`([A-Z][A-Z0-9_]*)`/g)]
    .map((match) => match[1])
    .find(
      (code): code is ErrorCode =>
        code !== undefined &&
        (ERROR_CODES as readonly string[]).includes(code) &&
        API_ERROR_STATUS[code as ErrorCode] === statusCode,
    );
  const code = named ?? ERROR_CODES.find((candidate) => API_ERROR_STATUS[candidate] === statusCode);
  const example: JsonObject = {
    statusCode,
    code: code ?? 'INTERNAL_ERROR',
    messageKey: `errors.${code ?? 'INTERNAL_ERROR'}`,
    requestId: PLACEHOLDER_UUID,
  };
  if (code === 'VALIDATION_ERROR') {
    example.params = { fields: [{ field: 'exampleField', rule: 'invalid_format' }] };
  }
  return example;
}

/** Whether a response schema is the shared error envelope. */
function isErrorEnvelopeSchema(schema: unknown): boolean {
  if (!isObject(schema)) return false;
  if (schema.$ref === '#/components/schemas/ErrorEnvelope') return true;
  return (
    Array.isArray(schema.allOf) &&
    schema.allOf.some(
      (member) => isObject(member) && member.$ref === '#/components/schemas/ErrorEnvelope',
    )
  );
}

function isBinarySchema(schema: unknown): boolean {
  return isObject(schema) && schema.format === 'binary';
}

function addExample(
  media: JsonObject,
  components: JsonObject,
  mode: 'required' | 'all',
  preset?: unknown,
): void {
  if (media.example !== undefined || media.examples !== undefined) return;
  if (!isObject(media.schema) || isBinarySchema(media.schema)) return;
  const value = preset ?? exampleForSchema(media.schema, components, '', mode);
  if (value === undefined) return;
  media.examples = { example: { summary: EXAMPLE_SUMMARY, value } };
}

/**
 * Adds descriptions and examples to the generated document in place.
 * Metadata only: no path, schema, role or status is touched, so the
 * typed client generated from the document is unchanged.
 */
export function enrichOpenApiDocument(document: OpenApiDocument): OpenApiDocument {
  const doc = document as unknown as JsonObject;
  const components =
    isObject(doc.components) && isObject(doc.components.schemas) ? doc.components.schemas : {};
  const paths = isObject(doc.paths) ? doc.paths : {};

  for (const item of Object.values(paths)) {
    if (!isObject(item)) continue;
    for (const operation of Object.values(item)) {
      if (!isObject(operation) || typeof operation.summary !== 'string') continue;

      if (typeof operation.description !== 'string' || operation.description.trim() === '') {
        const roles = Array.isArray(operation['x-roles']) ? operation['x-roles'] : [];
        operation.description =
          `${operation.summary}. Audience: ${roles.join(', ') || 'see x-roles'}. ` +
          'See the response schemas for the exact shapes and error codes.';
      }

      if (isObject(operation.requestBody) && isObject(operation.requestBody.content)) {
        for (const media of Object.values(operation.requestBody.content)) {
          if (isObject(media)) addExample(media, components, 'required');
        }
      }

      if (isObject(operation.responses)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          if (!isObject(response) || !isObject(response.content)) continue;
          const description = typeof response.description === 'string' ? response.description : '';
          for (const [contentType, media] of Object.entries(response.content)) {
            if (!isObject(media)) continue;
            if (
              status.startsWith('2') ||
              contentType !== 'application/json' ||
              !isErrorEnvelopeSchema(media.schema)
            ) {
              // A non-2xx body that is not the envelope (readiness 503)
              // gets a schema example like any other body.
              addExample(media, components, 'all');
            } else {
              addExample(media, components, 'all', errorExample(status, description));
            }
          }
        }
      }
    }
  }
  return document;
}
