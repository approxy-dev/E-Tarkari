import type { HealthReport } from '@etarkari/shared/api-types';
import { registry, z } from '../registry.js';

/**
 * Response schemas for the two probes.
 *
 * The same objects validate nothing at runtime — the handlers return plain
 * objects — but they are the document, and a compile-time assertion at the
 * bottom ties them to `HealthReport`, so a handler that starts returning a
 * different shape fails the build rather than silently making the document
 * wrong.
 */

/**
 * `/health` — liveness.
 *
 * Reports only that the process is running. It deliberately carries no
 * dependency status: a liveness probe that reads the database would have an
 * orchestrator restart healthy processes during a database blip, turning a short
 * outage into a rolling one.
 */
export const LivenessSchema = registry.register(
  'Liveness',
  z
    .object({
      status: z.literal('ok').describe('Always "ok" when the process can answer at all.'),
      uptimeSeconds: z.number().int().nonnegative().describe('Seconds since the process started.'),
    })
    .openapi({
      description: 'The process is alive. No dependency is checked, by design.',
      additionalProperties: false,
    }),
);

/** One dependency's verdict inside a readiness report. */
export const ReadinessCheckSchema = registry.register(
  'ReadinessCheck',
  z
    .object({
      name: z
        .enum(['database', 'redis', 'storage'])
        .describe(
          '"redis" is reported only when REDIS_URL is configured; the in-process memory ' +
            'adapter is never probed because it cannot fail.',
        ),
      status: z.enum(['up', 'down']),
      latencyMs: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('How long this check took, for spotting a degrading dependency.'),
    })
    .openapi({ description: 'The result of one readiness check.', additionalProperties: false }),
);

/**
 * `/ready` — readiness.
 *
 * The status code carries the verdict (200 vs 503) because a load balancer reads
 * the code and ignores the body; the body carries the detail because an operator
 * needs to know which dependency failed.
 */
export const ReadinessSchema = registry.register(
  'Readiness',
  z
    .object({
      status: z
        .enum(['ok', 'degraded', 'down'])
        .describe('"ok" only when every configured dependency is up.'),
      uptimeSeconds: z.number().int().nonnegative(),
      checks: z.array(ReadinessCheckSchema),
    })
    .openapi({
      description:
        'Whether traffic should be sent here. Served with 200 when healthy and 503 otherwise.',
      additionalProperties: false,
    }),
);

/**
 * Compile-time proof that the document matches what the handlers return.
 *
 * `HealthReport` is the type the controller is annotated with, so if the handler
 * changes and these schemas do not, one of the two assertions below fails to
 * compile. That is the only mechanism that keeps a hand-written schema honest.
 */
type AssertSame<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

export const livenessMatchesSharedType: AssertSame<
  z.infer<typeof LivenessSchema>,
  { status: 'ok'; uptimeSeconds: number }
> = true;

export const readinessMatchesSharedType: AssertSame<
  z.infer<typeof ReadinessSchema>,
  HealthReport
> = true;
