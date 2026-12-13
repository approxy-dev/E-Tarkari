import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../registry.js';
import { ErrorEnvelopeSchema, ValidationFieldErrorSchema } from '../schemas/common.schema.js';
import { LivenessSchema, ReadinessSchema } from '../schemas/health.schema.js';

/**
 * Shared response fragments, declared once so every operation advertises the
 * same error shape.
 */

/** A generic error response. */
function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: ErrorEnvelopeSchema } },
  };
}

/**
 * The responses every ordinary route can produce beyond its success case.
 *
 * `429` is real for anything not `@SkipRateLimit`: the coarse limit is mounted
 * ahead of the router, so a request that would have failed validation is still
 * counted and can be rejected with 429 first.
 */
export const COMMON_ERROR_RESPONSES = {
  429: errorResponse('Too many requests. Wait for the seconds given in Retry-After.'),
  500: errorResponse(
    'An unexpected error. The body carries a code and a request id, never detail.',
  ),
} as const;

/** A 422, listing the fields that failed and the rule each one broke. */
export const VALIDATION_ERROR_RESPONSE = {
  description:
    'The request body failed validation. `params.fields` names each offending field and the rule it broke.',
  content: {
    'application/json': {
      schema: ErrorEnvelopeSchema.openapi({
        description: 'A validation failure, with `params.fields` populated.',
        example: {
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          messageKey: 'errors.VALIDATION_ERROR',
          params: {
            fields: [{ field: 'phone', rule: 'invalid_format' }] satisfies Array<
              z.infer<typeof ValidationFieldErrorSchema>
            >,
          },
          requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
        },
      }),
    },
  },
} as const;

/** A 401 for a route that requires a token. */
export const UNAUTHORIZED_RESPONSE = errorResponse('Missing, malformed or expired credentials.');

/** A 403 for a route whose role list does not include the caller. */
export const FORBIDDEN_RESPONSE = errorResponse(
  'Authenticated, but this role may not use this route.',
);

/**
 * Registers the probe operations.
 *
 * The role list here duplicates `@ApiRoles` on the controller. The OpenAPI layer
 * cannot read the controller's metadata without instantiating the application,
 * and the export script must run without one — so instead of an import that
 * would make both wrong together, the duplication is compared at build time by
 * `compareRoutes`, which fails when the two disagree.
 */
export function registerHealthPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    summary: 'Liveness probe',
    description:
      'Reports that the process is running. Deliberately checks no dependency: a liveness ' +
      'probe that reads the database makes an orchestrator restart healthy processes during a ' +
      'database blip.',
    tags: ['health'],
    'x-roles': ['public'],
    responses: {
      200: {
        description: 'The process is alive.',
        content: { 'application/json': { schema: LivenessSchema } },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/ready',
    operationId: 'getReadiness',
    summary: 'Readiness probe',
    description:
      'Reports whether this instance should receive traffic. Checks the database always, and ' +
      'the cache only when REDIS_URL is configured. Returns 503 when any check fails, because ' +
      'a load balancer reads the status code and ignores the body.',
    tags: ['health'],
    'x-roles': ['public'],
    responses: {
      200: {
        description: 'Every configured dependency is up.',
        content: { 'application/json': { schema: ReadinessSchema } },
      },
      503: {
        description: 'At least one dependency is down. The body names which.',
        content: { 'application/json': { schema: ReadinessSchema } },
      },
    },
  });
}
