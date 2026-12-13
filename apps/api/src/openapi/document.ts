import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import type { INestApplicationContext } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { API_ROLES_METADATA, type ApiRole } from '../common/decorators/api-roles.decorator.js';
import { servedPath } from '../http/routing.js';

/**
 * Reads the routes the application actually serves.
 *
 * The document is generated from Zod schemas, but *which* routes exist cannot be
 * inferred from them: the registry only knows what was registered. This walks
 * the real module graph, so the two lists can be compared. A route that exists
 * without a document entry, or a document entry for a route that does not
 * exist, is a bug in both directions and both are caught in `validateDocument`.
 */

/** An HTTP method as OpenAPI spells it. */
export type DocumentedMethod = 'get' | 'post' | 'put' | 'delete' | 'patch' | 'head' | 'options';

/**
 * `RequestMethod` is the reverse enum Nest stores in `METHOD_METADATA`.
 *
 * `ALL` has no OpenAPI equivalent and is rejected rather than guessed: a route
 * that answers every verb cannot be described by one operation, and it is
 * almost always a mistake in a REST API.
 */
const METHOD_NAMES: Partial<Record<RequestMethod, DocumentedMethod>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.DELETE]: 'delete',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.HEAD]: 'head',
  [RequestMethod.OPTIONS]: 'options',
};

export interface ApplicationRoute {
  /** Lowercase HTTP method, as OpenAPI and the registry use it. */
  method: DocumentedMethod;
  /** Path with the global prefix applied, in OpenAPI form, e.g. `/api/v1/users/{id}`. */
  path: string;
  /** Controller class name, for error messages. */
  controller: string;
  /** Handler method name, for error messages. */
  handler: string;
  /** Empty when no `@ApiRoles` was applied — the condition the caller rejects. */
  roles: ApiRole[];
}

/** Normalises a `@Controller`/`@Get` path fragment to a leading-slash form. */
function toPath(value: unknown): string {
  if (typeof value === 'string') return value === '' ? '/' : value;
  // Nest allows an array of paths; the first is the canonical one and the
  // document describes it. Enumerating all of them would document one handler
  // as several operations with the same operationId.
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '/';
}

/**
 * Every route the application serves, with its declared audience.
 *
 * Uses property descriptors rather than reading `prototype[name]`: a controller
 * may have a getter (the health controller computes `uptimeSeconds`), and
 * invoking it on the prototype would run code with no instance behind it.
 */
export function collectRoutes(app: INestApplicationContext): ApplicationRoute[] {
  const modules = app.get(ModulesContainer, { strict: false });
  const routes: ApplicationRoute[] = [];

  for (const moduleRef of modules.values()) {
    for (const wrapper of moduleRef.controllers.values()) {
      const metatype = wrapper.metatype;
      if (!metatype) continue;

      const controllerPath = toPath(Reflect.getMetadata(PATH_METADATA, metatype));
      const prototype = metatype.prototype as Record<string, unknown>;

      for (const name of Object.getOwnPropertyNames(prototype)) {
        const descriptor = Reflect.getOwnPropertyDescriptor(prototype, name);
        if (!descriptor || typeof descriptor.value !== 'function') continue;

        const requestMethod = Reflect.getMetadata(METHOD_METADATA, descriptor.value) as
          RequestMethod | undefined;
        if (requestMethod === undefined) continue;

        const method = METHOD_NAMES[requestMethod];
        if (!method) {
          throw new Error(
            `${metatype.name}.${name} answers every HTTP method, which OpenAPI cannot describe. ` +
              'Declare one method per handler.',
          );
        }

        const handlerPath = toPath(Reflect.getMetadata(PATH_METADATA, descriptor.value));
        // Class-level metadata is inherited by methods; `getMetadata` (not
        // `getOwnMetadata`) therefore picks up a controller-wide `@ApiRoles`.
        const roles = (Reflect.getMetadata(API_ROLES_METADATA, descriptor.value) ??
          Reflect.getMetadata(API_ROLES_METADATA, metatype) ??
          []) as ApiRole[];

        routes.push({
          method,
          // Nest spells a parameter `:id`; OpenAPI spells it `{id}`. The
          // document must use the OpenAPI form for the parameter to bind,
          // so the served route is normalised to that form here — the one
          // place both spellings meet — and `compareRoutes` stays an exact
          // string comparison.
          path: servedPath(controllerPath, handlerPath).replace(/:([A-Za-z0-9_]+)/g, '{$1}'),
          controller: metatype.name,
          handler: name,
          roles,
        });
      }
    }
  }

  // Stable order, so the document and any diff of it do not churn.
  return routes.sort((a, b) => `${a.path} ${a.method}`.localeCompare(`${b.path} ${b.method}`));
}

/** A route as the document registry describes it. */
export interface RegisteredOperation {
  method: DocumentedMethod;
  path: string;
  roles: ApiRole[];
}

/** Narrows a registry path to the methods this API can serve. */
function registryMethod(value: string): DocumentedMethod | null {
  return (['get', 'post', 'put', 'delete', 'patch', 'head', 'options'] as const).includes(
    value as DocumentedMethod,
  )
    ? (value as DocumentedMethod)
    : null;
}

import type { OpenApiDocument } from './build.js';

/**
 * Reads the operations a generated document advertises.
 *
 * Kept separate from generation so the comparison works on plain data and can be
 * unit-tested without building a Nest application.
 */
export function operationsFromDocument(document: OpenApiDocument): RegisteredOperation[] {
  const operations: RegisteredOperation[] = [];
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    // A path item may be a `$ref`; there is nothing to read from one.
    if (!item || typeof item !== 'object') continue;
    for (const [key, operation] of Object.entries(item as Record<string, unknown>)) {
      const method = registryMethod(key);
      if (!method) continue;
      const roles = (operation as { 'x-roles'?: ApiRole[] } | undefined)?.['x-roles'] ?? [];
      operations.push({ method, path, roles });
    }
  }
  return operations;
}

export type DocumentProblem =
  | { kind: 'missing-roles'; route: ApplicationRoute }
  | { kind: 'undocumented'; route: ApplicationRoute }
  | { kind: 'phantom'; operation: RegisteredOperation }
  | { kind: 'roles-mismatch'; route: ApplicationRoute; documented: ApiRole[] };

/**
 * Compares the served API with the documented one.
 *
 * Returns every difference rather than throwing on the first, because a change
 * that renames a route typically produces three problems at once (the old path
 * becomes a phantom, the new one undocumented) and fixing them one boot at a
 * time is needlessly slow.
 */
export function compareRoutes(
  routes: ApplicationRoute[],
  operations: RegisteredOperation[],
): DocumentProblem[] {
  const problems: DocumentProblem[] = [];
  const documented = new Map(
    operations.map((operation) => [`${operation.method} ${operation.path}`, operation]),
  );
  const served = new Set(routes.map((route) => `${route.method} ${route.path}`));

  for (const route of routes) {
    if (route.roles.length === 0) {
      problems.push({ kind: 'missing-roles', route });
      continue;
    }
    const operation = documented.get(`${route.method} ${route.path}`);
    if (!operation) {
      problems.push({ kind: 'undocumented', route });
      continue;
    }
    const sameRoles =
      operation.roles.length === route.roles.length &&
      [...route.roles].sort().join(',') === [...operation.roles].sort().join(',');
    if (!sameRoles) {
      problems.push({ kind: 'roles-mismatch', route, documented: operation.roles });
    }
  }

  for (const operation of operations) {
    if (!served.has(`${operation.method} ${operation.path}`)) {
      problems.push({ kind: 'phantom', operation });
    }
  }

  return problems;
}

/** One line per problem, for a boot failure or a test assertion. */
export function describeProblems(problems: DocumentProblem[]): string {
  return problems
    .map((problem) => {
      switch (problem.kind) {
        case 'missing-roles':
          return `${problem.route.method.toUpperCase()} ${problem.route.path} (${problem.route.controller}.${problem.route.handler}) has no @ApiRoles`;
        case 'undocumented':
          return `${problem.route.method.toUpperCase()} ${problem.route.path} (${problem.route.controller}.${problem.route.handler}) is served but not documented`;
        case 'phantom':
          return `${problem.operation.method.toUpperCase()} ${problem.operation.path} is documented but not served`;
        case 'roles-mismatch':
          return `${problem.route.method.toUpperCase()} ${problem.route.path} serves [${problem.route.roles.join(', ')}] but is documented as [${problem.documented.join(', ')}]`;
      }
    })
    .join('\n');
}
