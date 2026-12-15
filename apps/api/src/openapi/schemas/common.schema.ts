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
 * `code` is typed as a string rather than an enum of every code: the enum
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

/** A live flash deal as shoppers see it on a variant/line (0032). */
export const FlashDealSummarySchema = registry.register(
  'FlashDealSummary',
  z
    .object({
      id: z.string().uuid(),
      dealPrice: z
        .string()
        .describe(
          'Deal unit price, NPR decimal string. The price actually charged for the deal quantity.',
        ),
      regularPrice: z
        .string()
        .describe('Regular unit price the deal cuts from, NPR decimal string.'),
      discountPct: z.number().int().describe('Whole-percent saving against the regular price.'),
      endsAt: z.string().describe('ISO 8601 instant the deal stops applying.'),
      stockRemaining: z
        .string()
        .nullable()
        .describe(
          'Deal quantity still claimable (sold units, decimal string), or null when uncapped. Quantity beyond it prices at the regular price.',
        ),
    })
    .openapi({
      description:
        'The live flash deal on a variant. Display, cart, checkout and the order snapshot all price from this same deal; placement claims its stock atomically.',
      additionalProperties: false,
    }),
);
export type FlashDealSummary = z.infer<typeof FlashDealSummarySchema>;

/**
 * The code-to-status table, published as a specification extension.
 *
 * A generated client needs the mapping, and it cannot be recovered from the
 * description strings. `API_ERROR_STATUS` stays the single source: this is a
 * copy, so a code added there without a rebuild cannot appear here differently.
 */
export const ERROR_CODE_TABLE: Record<ErrorCode, number> = { ...API_ERROR_STATUS };

/**
 * An explicit slug (stores T3.03, categories T3.05). Lowercase ASCII
 * words joined by single hyphens, 3–80 characters. Reserved words are
 * refused in the service (they would collide with route segments); a
 * taken slug is 409 `SLUG_TAKEN`. Omit it to derive one from `nameEn`
 * (a numeric suffix is added when the derived slug is taken).
 */
export const slugSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) || value.length < 3 || value.length > 80) {
      ctx.addIssue({ code: 'custom', params: { rule: 'slug_format' } });
    }
  })
  .openapi({
    description:
      'URL slug: lowercase letters, digits and single hyphens, 3–80 characters. ' +
      'Omit to derive one from `nameEn` (a numeric suffix is added when taken); ' +
      'an explicit slug that is taken is 409 `SLUG_TAKEN`.',
    example: 'fresh-tarkari-thamel',
  });
