import { API_ERROR_STATUS, ERROR_CODES, type ErrorCode } from '@etarkari/shared/constants';
import { registry, z } from '../registry.js';

/**
 * Components every route shares.
 *
 * Registered by name so the generator emits one definition under
 * `components/schemas` and every use site is a `$ref`. Inlining the envelope at
 * each route would make a generated client produce a structurally identical but
 * nominally distinct error type per endpoint.
 */

/** One validation failure: a field name and the rule it broke. */
export const ValidationFieldErrorSchema = registry.register(
  'ValidationFieldError',
  z
    .object({
      field: z.string().describe('Dotted path of the offending field, e.g. "address.latitude".'),
      rule: z.string().describe('Which rule failed, e.g. "too_small". Never the submitted value.'),
    })
    .openapi({ description: 'One field that failed validation.', additionalProperties: false }),
);

/**
 * The one error body.
 *
 * Mirrors `ApiErrorBody` in `@etarkari/shared/constants`. A test asserts the two
 * stay structurally identical, because this is what the document advertises and
 * that is what clients compile against.
 *
 * `code` is typed as a string rather than an enum of all 45 codes: the enum
 * would appear verbatim in the document and in every generated client, and a
 * client is supposed to tolerate an unrecognised code (it renders a generic
 * message), not fail to parse the response. The full list is published as a
 * description instead.
 */
export const ErrorEnvelopeSchema = registry.register(
  'ErrorEnvelope',
  z
    .object({
      statusCode: z
        .number()
        .int()
        .describe('HTTP status, repeated in the body so a client need not read the header.'),
      code: z
        .string()
        .describe(
          'Stable machine-readable code; clients switch on this, never on the message. ' +
            `One of: ${ERROR_CODES.join(', ')}.`,
        ),
      messageKey: z
        .string()
        .describe('Translation key such as "errors.NOT_FOUND", resolved by the client.'),
      params: z
        .record(z.string(), z.union([z.string(), z.number(), z.array(ValidationFieldErrorSchema)]))
        .optional()
        .describe(
          'Values interpolated into the translated message. Never contains a secret or a submitted value.',
        ),
      requestId: z
        .string()
        .describe('Correlates this response with a log line. Echoed from X-Request-Id.'),
    })
    .openapi({
      description:
        'The single error shape, used by every non-2xx response. The status code is always ' +
        'derived from the code, so the two cannot disagree.',
      additionalProperties: false,
    }),
);

/**
 * The code-to-status table, published as a specification extension.
 *
 * A generated client needs the mapping, and it cannot be recovered from the 45
 * description strings. `API_ERROR_STATUS` stays the single source: this is a
 * copy, so a code added there without a rebuild cannot appear here differently.
 */
export const ERROR_CODE_TABLE: Record<ErrorCode, number> = { ...API_ERROR_STATUS };
