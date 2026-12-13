import type { INestApplicationContext } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApiDocument, type OpenApiDocument } from './build.js';
import {
  collectRoutes,
  compareRoutes,
  describeProblems,
  operationsFromDocument,
  type DocumentProblem,
} from './document.js';

/**
 * Builds the document and proves it agrees with the running application.
 *
 * The document is generated from Zod schemas, and nothing ties a registered path
 * to a handler: register an operation for a route that does not exist, or add a
 * route and forget to register it, and the document is silently wrong. This runs
 * the comparison in both directions and throws with every difference listed.
 *
 * It is called from `main.ts` at boot, so a mismatch fails the start of the
 * process rather than reaching a generated client.
 */

export interface VerifiedDocument {
  document: OpenApiDocument;
  routeCount: number;
}

export class OpenApiDocumentMismatchError extends Error {
  constructor(public readonly problems: DocumentProblem[]) {
    super(
      `The OpenAPI document does not match the served API (${problems.length} problem(s)):\n` +
        describeProblems(problems),
    );
    this.name = 'OpenApiDocumentMismatchError';
  }
}

/** Returns the document, or throws `OpenApiDocumentMismatchError`. */
export function documentAndVerify(app: INestApplicationContext): VerifiedDocument {
  const document = buildOpenApiDocument();
  const routes = collectRoutes(app);
  const operations = operationsFromDocument(document);
  const problems = compareRoutes(routes, operations);
  if (problems.length > 0) throw new OpenApiDocumentMismatchError(problems);
  return { document, routeCount: routes.length };
}

/**
 * The document as `@nestjs/swagger`'s `setup` accepts it.
 *
 * Two structural differences, both resolved by a cast in one place rather than
 * at every call site:
 *
 *  - `openapi3-ts` types `paths` as optional because a document may legitimately
 *    be components-only; nestjs/swagger requires it. A generated document
 *    always has `paths` (possibly `{}`).
 *  - Both packages declare their own `PathsObject`, so the two unions do not
 *    unify even though the values are identical.
 *
 * This is a cast between two declarations of the same JSON object, not a lie
 * about runtime behaviour.
 */
export function asSwaggerDocument(
  document: OpenApiDocument,
): Parameters<typeof SwaggerModule.setup>[2] {
  return document as unknown as Parameters<typeof SwaggerModule.setup>[2];
}
