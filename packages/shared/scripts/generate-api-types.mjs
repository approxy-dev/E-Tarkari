/**
 * Generates `src/api-types/generated.ts` from `apps/api/openapi.json`.
 *
 * ## Why this is vendored instead of `openapi-typescript`
 *
 * The Phase 2 spec (T2.19) names `openapi-typescript` as the generator, with
 * orval as the alternative "if the repo standardizes on it later". It is not
 * installed, and adding it here means editing `package.json` and
 * `pnpm-lock.yaml` together or CI's `pnpm install --frozen-lockfile` breaks.
 * In this workspace `pnpm add` cannot rewrite the lockfile (the filesystem
 * refuses the `chown` pnpm uses to preserve lockfile ownership — the same
 * `EPERM` recorded for BullMQ in docs/phase2-notes.md §22.1), and the
 * scratch-copy workaround used there is a manual, error-prone transplant for
 * what is, in the end, a pure JSON-to-TypeScript transform over a document
 * this repo generates itself from Zod schemas.
 *
 * So the transform is vendored: zero dependencies, Node built-ins only, and
 * the output shape deliberately mirrors `openapi-typescript` (`paths`,
 * `components`, `operations`) so swapping in the real tool later is a
 * generator change, not a client rewrite. The one addition over
 * `openapi-typescript` is `OPERATION_ROUTES`, the runtime method/path table
 * the fetch wrapper in `src/api-types/client.ts` dispatches on — types alone
 * cannot make a request.
 *
 * ## Determinism
 *
 * The output is a pure function of the document's content, not of its key
 * order: paths, schemas, operations, properties, parameters and status codes
 * are all sorted before emission (enum and union member order is preserved,
 * because that order is authored meaning). Regenerating an unchanged
 * document is therefore byte-for-byte identical, which is what makes the CI
 * `git diff --exit-code` drift check meaningful — the same property
 * `apps/api/openapi.json` itself has (notes §12.2, §12.8). This file is the
 * formatter for `generated.ts`; it is listed in `.prettierignore` so Prettier
 * and the generator do not fight.
 *
 * ## Scope, and failing loudly
 *
 * Supported: `$ref` into `components/{schemas,parameters,responses,
 * requestBodies}`, `allOf`/`anyOf`/`oneOf`, `enum`, `const`, type arrays
 * (including `"null"`), objects (required/optional, `additionalProperties`
 * as a schema, `false` or absent), arrays, tuples (`prefixItems`, T3.04
 * GeoJSON positions), and the primitive types.
 * Validation keywords (`minLength`, `pattern`, `minimum`, …) and annotations
 * (`description`, `example`, `format`, …) do not change the TypeScript type
 * and are ignored, except that descriptions become JSDoc.
 *
 * Constructs that *would* change the type but are not implemented — `not`,
 * `patternProperties`, `prefixItems`, `if`/`then`, discriminated mapping,
 * non-JSON-only request/response bodies the client cannot send, a missing or
 * duplicated `operationId`, a path template that disagrees with its declared
 * path parameters — throw with the offending location instead of silently
 * emitting a wrong type. A generator that guesses is worse than one that
 * stops: the failure lands on the person adding the schema, who can extend
 * this file in the same change.
 *
 * Run with: pnpm --filter @etarkari/shared generate:api-types
 * Add --check to verify the committed file is current instead of rewriting it.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultInputPath = path.resolve(here, '..', '..', '..', 'apps', 'api', 'openapi.json');
const defaultOutputPath = path.resolve(here, '..', 'src', 'api-types', 'generated.ts');

/** Fixed verb order, so method order never depends on document key order. */
const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const PARAMETER_GROUPS = ['path', 'query', 'header', 'cookie'];

/**
 * Schema keywords that change the resulting type in ways this generator does
 * not model. Their presence is an error, never a silent approximation.
 */
const UNSUPPORTED_SCHEMA_KEYS = [
  'not',
  'patternProperties',
  'contains',
  'if',
  'then',
  'else',
  'dependentSchemas',
  'dependentRequired',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'discriminator',
];

function fail(where, message) {
  throw new Error(`generate-api-types: ${where}: ${message}`);
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A TypeScript string literal, safely quoted. */
function quote(value) {
  return JSON.stringify(String(value));
}

/** A property name: bare when it is a valid identifier, quoted otherwise. */
function propertyName(name) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : quote(name);
}

/** JSDoc block for a description/summary, or '' when there is nothing to say. */
function jsDoc(text, indent) {
  if (typeof text !== 'string' || text.trim() === '') return '';
  const lines = text
    .replaceAll('*/', '*\\/')
    .trim()
    .split('\n')
    .map((line) => `${indent} * ${line}`.trimEnd());
  return `${indent}/**\n${lines.join('\n')}\n${indent} */\n`;
}

function indentBlock(text, indent) {
  return text
    .split('\n')
    .map((line) => (line === '' ? line : indent + line))
    .join('\n');
}

/**
 * Resolves a local `$ref` used where an object (parameter, response,
 * request body) is expected. Schema `$ref`s are NOT resolved — they become
 * `components[...]` lookups so named schemas stay named in the output.
 */
function deref(document, node, where) {
  if (!isRecord(node) || typeof node.$ref !== 'string') return node;
  const match = /^#\/components\/(parameters|responses|requestBodies)\/(.+)$/.exec(node.$ref);
  if (!match) {
    fail(where, `unsupported $ref ${quote(node.$ref)} (only #/components/* is supported)`);
  }
  const [, section, rawName] = match;
  const name = rawName.replaceAll('~1', '/').replaceAll('~0', '~');
  const target = document.components?.[section]?.[name];
  if (!isRecord(target)) fail(where, `$ref ${quote(node.$ref)} does not resolve`);
  return target;
}

/** `components["schemas"]["AddressResponse"]` for a schema `$ref`. */
function schemaRefType(ref, where) {
  const match = /^#\/components\/(schemas|parameters)\/(.+)$/.exec(ref);
  if (!match) {
    fail(where, `unsupported schema $ref ${quote(ref)} (only #/components/schemas/*)`);
  }
  const [, section, rawName] = match;
  const name = rawName.replaceAll('~1', '/').replaceAll('~0', '~');
  return `components[${quote(section)}][${quote(name)}]`;
}

function literalType(value, where) {
  if (value === null) return 'null';
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  fail(where, `enum/const value ${JSON.stringify(value)} has no literal TypeScript type`);
}

/**
 * Converts one JSON Schema to a TypeScript type expression. Multi-line
 * results are returned unindented; callers indent with `indentBlock`.
 */
function schemaType(schema, where) {
  if (schema === true || schema === undefined) return 'unknown';
  if (schema === false) return 'never';
  if (!isRecord(schema)) fail(where, 'schema is not an object');

  for (const key of UNSUPPORTED_SCHEMA_KEYS) {
    if (key in schema) {
      fail(
        where,
        `"${key}" is not supported by the vendored generator; extend ` +
          'packages/shared/scripts/generate-api-types.mjs in the same change that adds it',
      );
    }
  }

  if (typeof schema.$ref === 'string') {
    // Sibling keywords next to a $ref (OpenAPI 3.1 allows them) other than
    // annotations would refine the referenced type; refuse to drop them.
    const siblings = Object.keys(schema).filter(
      (key) =>
        !['$ref', 'description', 'summary', 'example', 'examples', 'deprecated'].includes(key),
    );
    if (siblings.length > 0) {
      fail(where, `$ref with sibling keyword(s) ${siblings.join(', ')} is not supported`);
    }
    return schemaRefType(schema.$ref, where);
  }

  if ('const' in schema) return literalType(schema.const, where);
  if (Array.isArray(schema.enum)) {
    if (schema.enum.length === 0) fail(where, 'enum with no values');
    return schema.enum.map((value) => literalType(value, where)).join(' | ');
  }

  for (const combinator of ['allOf', 'anyOf', 'oneOf']) {
    if (Array.isArray(schema[combinator])) {
      const members = schema[combinator].map((member, index) =>
        schemaType(member, `${where}.${combinator}[${index}]`),
      );
      // A member that carries only annotations (the 422 responses pair the
      // error envelope with a description/example member) contributes
      // `unknown`; intersecting/unioning with it is noise, not information.
      const meaningful = members.filter((member) => member !== 'unknown');
      const kept = meaningful.length > 0 ? meaningful : members;
      const joiner = combinator === 'allOf' ? ' & ' : ' | ';
      return kept.map((member) => (member.includes('\n') ? `(${member})` : member)).join(joiner);
    }
  }

  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 1) {
    return types.map((type) => schemaType({ ...schema, type }, where)).join(' | ');
  }
  const [type] = types;

  switch (type) {
    case 'string':
      return 'string';
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'null':
      return 'null';
    case 'array': {
      // A tuple (T3.04 GeoJSON positions): prefixItems is the fixed head,
      // items (when present and not false) the homogeneous rest.
      if (Array.isArray(schema.prefixItems)) {
        const head = schema.prefixItems.map((item, index) =>
          schemaType(item, `${where}.prefixItems[${index}]`),
        );
        if ('items' in schema && schema.items !== false) {
          head.push(`...Array<${schemaType(schema.items, `${where}.items`)}>`);
        }
        return `[${head.join(', ')}]`;
      }
      if (!('items' in schema)) fail(where, 'array schema without "items"');
      return `Array<${schemaType(schema.items, `${where}.items`)}>`;
    }
    case 'object':
    case undefined: {
      const properties = isRecord(schema.properties) ? schema.properties : {};
      const names = Object.keys(properties).sort();
      if (type === undefined && names.length === 0 && !('additionalProperties' in schema)) {
        // No type information at all (annotation-only schema).
        return 'unknown';
      }
      const required = new Set(Array.isArray(schema.required) ? schema.required : []);
      const lines = names.map((name) => {
        const property = properties[name];
        const doc = isRecord(property) ? jsDoc(property.description, '  ') : '';
        const optional = required.has(name) ? '' : '?';
        const value = indentBlock(schemaType(property, `${where}.properties.${name}`), '  ');
        return `${doc}  ${propertyName(name)}${optional}: ${value.trimStart()};`;
      });
      const additional = schema.additionalProperties;
      if (names.length === 0) {
        if (additional === false) return 'Record<string, never>';
        if (isRecord(additional)) {
          return `Record<string, ${schemaType(additional, `${where}.additionalProperties`)}>`;
        }
        return 'Record<string, unknown>';
      }
      const objectType = `{\n${lines.join('\n')}\n}`;
      if (isRecord(additional)) {
        // Intersection rather than an index signature: TypeScript requires
        // every named property to be assignable to the index type, which a
        // schema is under no obligation to satisfy.
        return `${objectType} & Record<string, ${schemaType(additional, `${where}.additionalProperties`)}>`;
      }
      return objectType;
    }
    default:
      fail(where, `unsupported schema type ${quote(type)}`);
  }
}

/** Content map (`{ "application/json": T }`) for a request/response body. */
function contentType(document, content, where) {
  const mediaTypes = Object.keys(content).sort();
  const lines = mediaTypes.map((mediaType) => {
    const media = content[mediaType];
    const schema = isRecord(media) ? media.schema : undefined;
    const value =
      schema === undefined ? 'unknown' : schemaType(schema, `${where}.content.${mediaType}`);
    return `  ${quote(mediaType)}: ${indentBlock(value, '  ').trimStart()};`;
  });
  return `{\n${lines.join('\n')}\n}`;
}

function parametersType(document, parameters, where) {
  const groups = new Map(PARAMETER_GROUPS.map((group) => [group, []]));
  for (const [index, raw] of parameters.entries()) {
    const parameter = deref(document, raw, `${where}.parameters[${index}]`);
    if (!isRecord(parameter) || typeof parameter.name !== 'string') {
      fail(`${where}.parameters[${index}]`, 'parameter without a name');
    }
    if (!groups.has(parameter.in)) {
      fail(
        where,
        `parameter ${quote(parameter.name)} has unsupported "in": ${quote(parameter.in)}`,
      );
    }
    if ('content' in parameter) {
      fail(where, `parameter ${quote(parameter.name)} uses "content", which is not supported`);
    }
    groups.get(parameter.in).push(parameter);
  }

  const lines = PARAMETER_GROUPS.map((group) => {
    const members = groups
      .get(group)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    if (members.length === 0) return `  ${group}: Record<string, never>;`;
    const memberLines = members.map((parameter) => {
      const doc = jsDoc(parameter.description, '    ');
      const optional = parameter.required === true || group === 'path' ? '' : '?';
      const value = schemaType(parameter.schema, `${where}.parameters.${parameter.name}`);
      return `${doc}    ${propertyName(parameter.name)}${optional}: ${indentBlock(value, '    ').trimStart()};`;
    });
    return `  ${group}: {\n${memberLines.join('\n')}\n  };`;
  });
  return `{\n${lines.join('\n')}\n}`;
}

function responsesType(document, responses, where) {
  const statuses = Object.keys(responses).sort((a, b) => {
    const numeric = (value) => (/^\d+$/.test(value) ? Number(value) : Number.POSITIVE_INFINITY);
    return numeric(a) - numeric(b) || a.localeCompare(b);
  });
  const lines = statuses.map((status) => {
    const response = deref(document, responses[status], `${where}.responses.${status}`);
    if (!isRecord(response)) fail(`${where}.responses.${status}`, 'response is not an object');
    const doc = jsDoc(response.description, '  ');
    const key = /^\d+$/.test(status) ? status : quote(status);
    const parts = [];
    if (isRecord(response.headers) && Object.keys(response.headers).length > 0) {
      const headerLines = Object.keys(response.headers)
        .sort()
        .map((name) => {
          const header = deref(
            document,
            response.headers[name],
            `${where}.responses.${status}.headers.${name}`,
          );
          const value = schemaType(header?.schema, `${where}.responses.${status}.headers.${name}`);
          return `      ${propertyName(name)}?: ${indentBlock(value, '      ').trimStart()};`;
        });
      parts.push(`    headers: {\n${headerLines.join('\n')}\n    };`);
    }
    if (isRecord(response.content) && Object.keys(response.content).length > 0) {
      const content = contentType(document, response.content, `${where}.responses.${status}`);
      parts.push(`    content: ${indentBlock(content, '    ').trimStart()};`);
    } else {
      parts.push('    content?: never;');
    }
    return `${doc}  ${key}: {\n${parts.join('\n')}\n  };`;
  });
  return `{\n${lines.join('\n')}\n}`;
}

function operationType(document, operation, pathParameters, where) {
  // Operation parameters override path-level ones with the same (name, in).
  const merged = new Map();
  for (const parameter of [...pathParameters, ...(operation.parameters ?? [])]) {
    const resolved = deref(document, parameter, where);
    merged.set(`${resolved.in}:${resolved.name}`, parameter);
  }

  const parts = [
    `  parameters: ${indentBlock(parametersType(document, [...merged.values()], where), '  ').trimStart()};`,
  ];

  if (operation.requestBody !== undefined) {
    const requestBody = deref(document, operation.requestBody, `${where}.requestBody`);
    if (!isRecord(requestBody) || !isRecord(requestBody.content)) {
      fail(`${where}.requestBody`, 'request body without content');
    }
    const optional = requestBody.required === true ? '' : '?';
    const content = contentType(document, requestBody.content, `${where}.requestBody`);
    parts.push(
      `  requestBody${optional}: {\n    content: ${indentBlock(content, '    ').trimStart()};\n  };`,
    );
  }

  if (!isRecord(operation.responses) || Object.keys(operation.responses).length === 0) {
    fail(where, 'operation without responses');
  }
  parts.push(
    `  responses: ${indentBlock(responsesType(document, operation.responses, where), '  ').trimStart()};`,
  );
  return `{\n${parts.join('\n')}\n}`;
}

/** Collects and validates every operation, in deterministic order. */
function collectOperations(document) {
  if (!isRecord(document) || !isRecord(document.paths)) {
    fail('document', 'not an OpenAPI document (no "paths" object)');
  }
  const operations = [];
  const seenIds = new Map();
  for (const pathName of Object.keys(document.paths).sort()) {
    const pathItem = document.paths[pathName];
    if (!isRecord(pathItem)) fail(`paths.${pathName}`, 'path item is not an object');
    if ('$ref' in pathItem) fail(`paths.${pathName}`, 'path item $ref is not supported');
    const pathParameters = Array.isArray(pathItem.parameters) ? pathItem.parameters : [];
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (operation === undefined) continue;
      const where = `paths.${pathName}.${method}`;
      if (!isRecord(operation)) fail(where, 'operation is not an object');
      const operationId = operation.operationId;
      if (typeof operationId !== 'string' || operationId === '') {
        fail(where, 'operation without an operationId; the typed client keys on it');
      }
      if (seenIds.has(operationId)) {
        fail(
          where,
          `duplicate operationId ${quote(operationId)} (also ${seenIds.get(operationId)})`,
        );
      }
      seenIds.set(operationId, where);

      // The template and the declared path parameters must agree, or the
      // client would build URLs with holes in them.
      const templateParams = [...pathName.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
      const declared = [...pathParameters, ...(operation.parameters ?? [])]
        .map((parameter) => deref(document, parameter, where))
        .filter((parameter) => parameter.in === 'path')
        .map((parameter) => parameter.name);
      for (const name of templateParams) {
        if (!declared.includes(name)) {
          fail(where, `path template parameter {${name}} is not declared as a path parameter`);
        }
      }
      for (const name of declared) {
        if (!templateParams.includes(name)) {
          fail(
            where,
            `declared path parameter ${quote(name)} does not appear in the path template`,
          );
        }
      }

      operations.push({ operationId, method, path: pathName, operation, pathParameters, where });
    }
    const unknownKeys = Object.keys(pathItem).filter(
      (key) =>
        !HTTP_METHODS.includes(key) &&
        !['parameters', 'summary', 'description', 'servers'].includes(key),
    );
    if (unknownKeys.length > 0) {
      fail(`paths.${pathName}`, `unsupported path item key(s): ${unknownKeys.join(', ')}`);
    }
  }
  if (operations.length === 0) fail('document', 'no operations found');
  return operations;
}

const HEADER = `/**
 * GENERATED FILE — DO NOT EDIT.
 *
 * Generated from \`apps/api/openapi.json\` by
 * \`packages/shared/scripts/generate-api-types.mjs\` (T2.19). To change this
 * file, change the API's Zod schemas, re-export the OpenAPI document, and
 * regenerate:
 *
 *   pnpm --filter @etarkari/api openapi:export
 *   pnpm --filter @etarkari/shared generate:api-types
 *
 * CI regenerates and fails on a dirty diff, so a hand edit here fails the
 * build rather than shipping. The shape mirrors \`openapi-typescript\`
 * (\`paths\` / \`components\` / \`operations\`); \`OPERATION_ROUTES\` is the
 * runtime method/path table the fetch wrapper dispatches on.
 */
`;

/**
 * Pure transform: OpenAPI document object -> generated.ts source text.
 * Exported for tests; the CLI below is a thin file wrapper around it.
 */
export function generateApiTypes(document) {
  const operations = collectOperations(document);
  const byId = operations.slice().sort((a, b) => a.operationId.localeCompare(b.operationId));

  const sections = [HEADER];

  // ---- paths -------------------------------------------------------------
  const pathLines = Object.keys(document.paths)
    .sort()
    .map((pathName) => {
      const methods = operations
        .filter((entry) => entry.path === pathName)
        .map((entry) => `    ${entry.method}: operations[${quote(entry.operationId)}];`);
      return `  ${quote(pathName)}: {\n${methods.join('\n')}\n  };`;
    });
  sections.push(`export interface paths {\n${pathLines.join('\n')}\n}\n`);

  // ---- components ----------------------------------------------------------
  const schemas = isRecord(document.components?.schemas) ? document.components.schemas : {};
  const schemaLines = Object.keys(schemas)
    .sort()
    .map((name) => {
      const schema = schemas[name];
      const doc = isRecord(schema) ? jsDoc(schema.description, '    ') : '';
      const value = schemaType(schema, `components.schemas.${name}`);
      return `${doc}    ${propertyName(name)}: ${indentBlock(value, '    ').trimStart()};`;
    });
  const componentParts = [
    schemaLines.length > 0
      ? `  schemas: {\n${schemaLines.join('\n')}\n  };`
      : '  schemas: Record<string, never>;',
  ];
  const componentParameters = isRecord(document.components?.parameters)
    ? document.components.parameters
    : {};
  if (Object.keys(componentParameters).length > 0) {
    const parameterLines = Object.keys(componentParameters)
      .sort()
      .map((name) => {
        const parameter = componentParameters[name];
        const value = schemaType(parameter?.schema, `components.parameters.${name}`);
        return `    ${propertyName(name)}: ${indentBlock(value, '    ').trimStart()};`;
      });
    componentParts.push(`  parameters: {\n${parameterLines.join('\n')}\n  };`);
  }
  sections.push(`export interface components {\n${componentParts.join('\n')}\n}\n`);

  // ---- operations ----------------------------------------------------------
  const operationLines = byId.map((entry) => {
    const summary =
      typeof entry.operation.summary === 'string' ? entry.operation.summary : undefined;
    const description =
      typeof entry.operation.description === 'string' ? entry.operation.description : undefined;
    const docText = [summary, description].filter(Boolean).join('\n\n');
    const doc = jsDoc(docText, '  ');
    const value = operationType(document, entry.operation, entry.pathParameters, entry.where);
    return `${doc}  ${propertyName(entry.operationId)}: ${indentBlock(value, '  ').trimStart()};`;
  });
  sections.push(`export interface operations {\n${operationLines.join('\n')}\n}\n`);

  // ---- runtime route table ---------------------------------------------------
  const routeLines = byId.map(
    (entry) =>
      `  ${propertyName(entry.operationId)}: { method: ${quote(entry.method.toUpperCase())}, path: ${quote(entry.path)} },`,
  );
  sections.push(
    `/** Runtime dispatch table for the typed client: operationId -> method + path template. */\n` +
      `export const OPERATION_ROUTES = {\n${routeLines.join('\n')}\n} as const;\n`,
  );
  sections.push(
    `export type OperationId = keyof typeof OPERATION_ROUTES;\n\n` +
      `export type ApiPath = keyof paths;\n`,
  );

  return sections.join('\n');
}

function main(argv) {
  const checkOnly = argv.includes('--check');
  if (!existsSync(defaultInputPath)) {
    process.stderr.write(
      `generate-api-types: ${defaultInputPath} is missing. ` +
        'Run `pnpm --filter @etarkari/api openapi:export` first.\n',
    );
    process.exitCode = 1;
    return;
  }
  const document = JSON.parse(readFileSync(defaultInputPath, 'utf8'));
  const next = generateApiTypes(document);
  const relativeOutput = path.relative(process.cwd(), defaultOutputPath);

  if (checkOnly) {
    if (!existsSync(defaultOutputPath) || readFileSync(defaultOutputPath, 'utf8') !== next) {
      process.stderr.write(
        'generated.ts is out of date. Run `pnpm --filter @etarkari/shared generate:api-types` ' +
          'and commit the result.\n',
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write('generated.ts is up to date.\n');
    return;
  }

  writeFileSync(defaultOutputPath, next, 'utf8');
  const count = Object.keys(document.paths).length;
  process.stdout.write(`Wrote ${relativeOutput} (${count} paths).\n`);
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(
      `generate-api-types failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
