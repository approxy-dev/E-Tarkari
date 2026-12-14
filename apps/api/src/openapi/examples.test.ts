import { describe, expect, it } from 'vitest';
import { API_ERROR_STATUS, ERROR_CODES } from '@etarkari/shared/constants';
import { buildOpenApiDocument } from './build.js';

/**
 * OpenAPI completeness coverage (T7.10): every operation carries a
 * summary and a description, every parameter is described, and every
 * JSON request/response body carries an illustrative example that
 * satisfies its schema's structural rules. Examples are generated in
 * `examples.ts`; this suite is what keeps a new route — or a schema
 * change that invalidates a generated value — from silently dropping
 * the coverage again.
 */

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const document = buildOpenApiDocument() as unknown as JsonObject;
const components =
  isObject(document.components) && isObject(document.components.schemas)
    ? document.components.schemas
    : {};
const paths = isObject(document.paths) ? document.paths : {};

interface Operation {
  label: string;
  operation: JsonObject;
}

const operations: Operation[] = [];
for (const [path, item] of Object.entries(paths)) {
  if (!isObject(item)) continue;
  for (const [method, operation] of Object.entries(item)) {
    if (isObject(operation) && typeof operation.operationId === 'string') {
      operations.push({ label: `${method.toUpperCase()} ${path}`, operation });
    }
  }
}

/**
 * Structural check of one example against its schema: types, required
 * properties, enums/const, string patterns and length bounds, numeric
 * bounds, array item shapes. Deliberately not a full JSON-Schema
 * validator — it proves the generated placeholder could be a real
 * value's shape, which is the claim the example makes. Recursive
 * references stop at the depth the generator truncated them.
 */
function checkExample(
  value: unknown,
  schema: unknown,
  where: string,
  problems: string[],
  depth = 0,
): void {
  if (!isObject(schema) || depth > 14) return;
  if (typeof schema.$ref === 'string') {
    const target = components[schema.$ref.replace('#/components/schemas/', '')];
    checkExample(value, target, where, problems, depth + 1);
    return;
  }
  if (Array.isArray(schema.allOf)) {
    for (const member of schema.allOf) checkExample(value, member, where, problems, depth + 1);
    return;
  }
  const variants = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : undefined;
  if (variants) {
    const fits = variants.some((variant) => {
      const sub: string[] = [];
      checkExample(value, variant, where, sub, depth + 1);
      return sub.length === 0;
    });
    if (!fits) problems.push(`${where}: matches no anyOf/oneOf variant`);
    return;
  }
  if (schema.const !== undefined && value !== schema.const) {
    problems.push(`${where}: expected const ${JSON.stringify(schema.const)}`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value as never)) {
    problems.push(`${where}: ${JSON.stringify(value)} is not one of the enum values`);
    return;
  }

  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === null) {
    if (!types.includes('null') && schema.type !== undefined) {
      problems.push(`${where}: null where type is ${JSON.stringify(schema.type)}`);
    }
    return;
  }
  const type = types.find((entry) => entry !== 'null');

  switch (type) {
    case 'string': {
      if (typeof value !== 'string') {
        problems.push(`${where}: expected string, got ${typeof value}`);
        return;
      }
      if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(value)) {
        problems.push(`${where}: ${JSON.stringify(value)} fails pattern ${schema.pattern}`);
      }
      if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
        problems.push(`${where}: shorter than minLength ${schema.minLength}`);
      }
      if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
        problems.push(`${where}: longer than maxLength ${schema.maxLength}`);
      }
      if (schema.format === 'uuid' && !/^[0-9a-f-]{36}$/i.test(value)) {
        problems.push(`${where}: not a uuid`);
      }
      return;
    }
    case 'integer':
    case 'number': {
      if (typeof value !== 'number') {
        problems.push(`${where}: expected number, got ${typeof value}`);
        return;
      }
      if (type === 'integer' && !Number.isInteger(value)) {
        problems.push(`${where}: not an integer`);
      }
      if (typeof schema.minimum === 'number' && value < schema.minimum) {
        problems.push(`${where}: below minimum ${schema.minimum}`);
      }
      if (typeof schema.maximum === 'number' && value > schema.maximum) {
        problems.push(`${where}: above maximum ${schema.maximum}`);
      }
      if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) {
        problems.push(`${where}: not above exclusiveMinimum ${schema.exclusiveMinimum}`);
      }
      return;
    }
    case 'boolean':
      if (typeof value !== 'boolean') problems.push(`${where}: expected boolean`);
      return;
    case 'array': {
      if (!Array.isArray(value)) {
        problems.push(`${where}: expected array`);
        return;
      }
      if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
        problems.push(`${where}: fewer than minItems ${schema.minItems}`);
      }
      value.forEach((entry, index) =>
        checkExample(entry, schema.items, `${where}[${index}]`, problems, depth + 1),
      );
      return;
    }
    case 'object':
    default: {
      if (!isObject(value)) {
        if (schema.properties !== undefined) problems.push(`${where}: expected object`);
        return;
      }
      const properties = isObject(schema.properties) ? schema.properties : {};
      const required = Array.isArray(schema.required) ? schema.required : [];
      for (const property of required) {
        if (typeof property === 'string' && !(property in value)) {
          problems.push(`${where}: missing required property ${property}`);
        }
      }
      for (const [property, propertyValue] of Object.entries(value)) {
        if (property in properties) {
          checkExample(
            propertyValue,
            properties[property],
            `${where}.${property}`,
            problems,
            depth + 1,
          );
        }
      }
    }
  }
}

function exampleValue(media: JsonObject): { present: boolean; value?: unknown } {
  if (media.example !== undefined) return { present: true, value: media.example };
  if (isObject(media.examples)) {
    const first = Object.values(media.examples)[0];
    if (isObject(first) && 'value' in first) return { present: true, value: first.value };
  }
  return { present: false };
}

describe('OpenAPI descriptions and examples (T7.10)', () => {
  it('documents a non-trivial operation set', () => {
    expect(operations.length).toBeGreaterThan(200);
  });

  it('every operation has a summary, a description and described parameters', () => {
    const problems: string[] = [];
    for (const { label, operation } of operations) {
      if (typeof operation.summary !== 'string' || operation.summary.trim() === '') {
        problems.push(`${label}: missing summary`);
      }
      if (typeof operation.description !== 'string' || operation.description.trim() === '') {
        problems.push(`${label}: missing description`);
      }
      if (Array.isArray(operation.parameters)) {
        for (const parameter of operation.parameters) {
          if (
            isObject(parameter) &&
            (typeof parameter.description !== 'string' || parameter.description.trim() === '')
          ) {
            problems.push(`${label}: parameter ${String(parameter.name)} has no description`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('every JSON request and response body carries a schema-shaped example', () => {
    const problems: string[] = [];
    let checked = 0;
    const checkMedia = (media: unknown, where: string) => {
      if (!isObject(media) || !isObject(media.schema)) return;
      if (media.schema.format === 'binary') return;
      const { present, value } = exampleValue(media);
      if (!present) {
        problems.push(`${where}: no example`);
        return;
      }
      checked += 1;
      checkExample(value, media.schema, where, problems);
    };

    for (const { label, operation } of operations) {
      if (isObject(operation.requestBody) && isObject(operation.requestBody.content)) {
        for (const [contentType, media] of Object.entries(operation.requestBody.content)) {
          if (contentType === 'application/json') checkMedia(media, `${label} request`);
        }
      }
      if (isObject(operation.responses)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          if (!isObject(response) || !isObject(response.content)) continue;
          for (const [contentType, media] of Object.entries(response.content)) {
            if (contentType === 'application/json') {
              checkMedia(media, `${label} response ${status}`);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(problems.slice(0, 40)).toEqual([]);
  });

  it('error examples name a real code whose status matches the response', () => {
    const problems: string[] = [];
    for (const { label, operation } of operations) {
      if (!isObject(operation.responses)) continue;
      for (const [status, response] of Object.entries(operation.responses)) {
        if (status.startsWith('2') || !isObject(response) || !isObject(response.content)) continue;
        const media = response.content['application/json'];
        if (!isObject(media) || !isObject(media.schema)) continue;
        // A non-envelope error body (readiness 503) is covered by the
        // schema-shape test above, not the envelope rules here.
        const schema = media.schema;
        const isEnvelope =
          schema.$ref === '#/components/schemas/ErrorEnvelope' ||
          (Array.isArray(schema.allOf) &&
            schema.allOf.some(
              (member) => isObject(member) && member.$ref === '#/components/schemas/ErrorEnvelope',
            ));
        if (!isEnvelope) continue;
        const { present, value } = exampleValue(media);
        if (!present || !isObject(value)) {
          problems.push(`${label} ${status}: missing error example`);
          continue;
        }
        const code = value.code;
        if (
          typeof code !== 'string' ||
          !(ERROR_CODES as readonly string[]).includes(code) ||
          API_ERROR_STATUS[code as (typeof ERROR_CODES)[number]] !== Number(status)
        ) {
          problems.push(`${label} ${status}: example code ${String(code)} does not match status`);
        }
        if (value.statusCode !== Number(status)) {
          problems.push(`${label} ${status}: example statusCode ${String(value.statusCode)}`);
        }
        if (value.messageKey !== `errors.${String(code)}`) {
          problems.push(`${label} ${status}: example messageKey ${String(value.messageKey)}`);
        }
      }
    }
    expect(problems.slice(0, 40)).toEqual([]);
  });

  it('every tag an operation uses is declared with a description', () => {
    const declared = new Map<string, string>();
    if (Array.isArray(document.tags)) {
      for (const tag of document.tags) {
        if (isObject(tag) && typeof tag.name === 'string') {
          declared.set(tag.name, typeof tag.description === 'string' ? tag.description : '');
        }
      }
    }
    const problems: string[] = [];
    for (const { label, operation } of operations) {
      if (!Array.isArray(operation.tags)) continue;
      for (const tag of operation.tags) {
        if (typeof tag === 'string' && !declared.get(tag)) {
          problems.push(`${label}: tag ${tag} is not declared with a description`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
