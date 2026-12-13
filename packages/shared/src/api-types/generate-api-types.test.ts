import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// The generator is a dependency-free Node script; its pure transform is
// imported directly so the tests exercise the exact code CI runs.
// @ts-expect-error -- plain .mjs script, no type declarations by design
import { generateApiTypes } from '../../scripts/generate-api-types.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const openApiPath = path.resolve(here, '..', '..', '..', '..', 'apps', 'api', 'openapi.json');
const generatedPath = path.resolve(here, 'generated.ts');

function fixtureDocument(): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: { title: 'Fixture', version: '0.0.0' },
    paths: {
      '/things/{id}': {
        get: {
          operationId: 'getThing',
          summary: 'Get a thing',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'verbose', in: 'query', schema: { type: 'boolean' } },
          ],
          responses: {
            200: {
              description: 'The thing.',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/Thing' } },
              },
            },
            404: {
              description: 'No thing.',
              content: {
                'application/json': { schema: { $ref: '#/components/schemas/Thing' } },
              },
            },
          },
        },
        delete: {
          operationId: 'deleteThing',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/Empty' } },
            },
          },
          responses: { 204: { description: 'Gone.' } },
        },
      },
    },
    components: {
      schemas: {
        Thing: {
          type: 'object',
          properties: {
            state: { type: 'string', enum: ['on', 'off'] },
            note: { type: ['string', 'null'] },
            tags: { type: 'array', items: { type: 'string' } },
            position: {
              type: 'array',
              prefixItems: [{ type: 'number' }, { type: 'number' }],
            },
            meta: { type: 'object', additionalProperties: { type: 'number' } },
          },
          required: ['state'],
          additionalProperties: false,
        },
        Empty: { type: 'object', properties: {}, additionalProperties: false },
        Wrapped: {
          allOf: [
            { $ref: '#/components/schemas/Thing' },
            { description: 'Annotation-only member.', example: {} },
          ],
        },
      },
    },
  };
}

/** Deep-shuffles object key order (arrays keep theirs: order is meaning). */
function shuffled(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shuffled);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .reverse()
        .map(([key, entry]) => [key, shuffled(entry)]),
    );
  }
  return value;
}

describe('generateApiTypes', () => {
  it('regenerates the committed generated.ts byte-for-byte from openapi.json', () => {
    const document = JSON.parse(readFileSync(openApiPath, 'utf8')) as unknown;
    const committed = readFileSync(generatedPath, 'utf8');
    expect(generateApiTypes(document)).toBe(committed);
    expect(committed).toContain('GENERATED FILE — DO NOT EDIT');
  });

  it('is deterministic regardless of document key order', () => {
    const document = fixtureDocument();
    expect(generateApiTypes(shuffled(document))).toBe(generateApiTypes(document));
  });

  it('emits paths, components, operations and the runtime route table', () => {
    const output = generateApiTypes(fixtureDocument()) as string;
    expect(output).toContain('export interface paths');
    expect(output).toContain('export interface components');
    expect(output).toContain('export interface operations');
    expect(output).toContain('getThing: { method: "GET", path: "/things/{id}" }');
    expect(output).toContain('deleteThing: { method: "DELETE", path: "/things/{id}" }');
  });

  it('converts enums, nullables, arrays, maps and empty objects', () => {
    const output = generateApiTypes(fixtureDocument()) as string;
    expect(output).toContain('state: "on" | "off";');
    expect(output).toContain('note?: string | null;');
    expect(output).toContain('tags?: Array<string>;');
    expect(output).toContain('position?: [number, number];');
    expect(output).toContain('meta?: Record<string, number>;');
    expect(output).toContain('Empty: Record<string, never>;');
  });

  it('drops annotation-only allOf members instead of intersecting with unknown', () => {
    const output = generateApiTypes(fixtureDocument()) as string;
    expect(output).toContain('Wrapped: components["schemas"]["Thing"];');
  });

  it('marks optional request bodies and body-less responses', () => {
    const output = generateApiTypes(fixtureDocument()) as string;
    expect(output).toContain('requestBody?: {');
    expect(output).toContain('204: {\n        content?: never;');
  });

  it('fails loudly on constructs it does not model', () => {
    const document = fixtureDocument() as {
      components: { schemas: Record<string, unknown> };
    };
    document.components.schemas.Thing = { not: { type: 'string' } };
    expect(() => generateApiTypes(document)).toThrow(/"not" is not supported/);
  });

  it('fails on a missing or duplicated operationId', () => {
    const missing = fixtureDocument() as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    delete missing.paths['/things/{id}']?.get?.operationId;
    expect(() => generateApiTypes(missing)).toThrow(/without an operationId/);

    const duplicated = fixtureDocument() as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const del = duplicated.paths['/things/{id}']?.delete;
    if (del) del.operationId = 'getThing';
    expect(() => generateApiTypes(duplicated)).toThrow(/duplicate operationId/);
  });

  it('fails when the path template and declared path parameters disagree', () => {
    const document = fixtureDocument() as {
      paths: Record<string, Record<string, { parameters: unknown[] }>>;
    };
    const get = document.paths['/things/{id}']?.get;
    if (get) get.parameters = get.parameters.filter((p) => (p as { in: string }).in !== 'path');
    expect(() => generateApiTypes(document)).toThrow(/\{id\} is not declared/);
  });
});
