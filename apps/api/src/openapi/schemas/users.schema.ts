import { ACCOUNT_STATUSES, USER_ROLES } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';

/**
 * Profile and admin user-status schemas (T2.15).
 *
 * These objects are both the runtime validation (the controllers pass them
 * to `ZodValidationPipe`) and the published document (ADR 0005), so a field
 * the API rejects cannot be documented as accepted, or the reverse.
 */

const languageSchema = z.enum(['en', 'ne']);

/** Same rule as signup (T2.12/T2.13): trimmed, 2–100 characters. */
const fullNameSchema = z.string().trim().min(2).max(100);

/**
 * An email being set on the profile.
 *
 * Lowercased here, once, so the stored value, the duplicate check and the
 * "did it change?" comparison in the service all see one canonical form.
 * The column is `citext`, so uniqueness was already case-insensitive; the
 * lowercase is about the value the profile returns not depending on how the
 * client happened to capitalise it.
 */
const emailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .transform((value) => value.toLowerCase())
  .openapi({
    description:
      'Email address. Stored lowercased and compared case-insensitively. ' +
      'Changing it clears email verification; send `null` to remove it.',
    example: 'customer@example.com',
  });

export const ProfileResponseSchema = registry.register(
  'ProfileResponse',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z.string(),
      phone: z
        .string()
        .describe(
          'The full phone number. This is the caller’s own profile, so unlike ' +
            'the auth responses it is not masked.',
        ),
      email: z.string().nullable().describe('The account email, or null when none is set.'),
      preferredLanguage: languageSchema,
      status: z.enum(ACCOUNT_STATUSES),
      phoneVerified: z
        .boolean()
        .describe('Whether possession of the phone number has been proved by OTP.'),
    })
    .openapi({ description: 'The signed-in user’s own profile.', additionalProperties: false }),
);
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;

export const UpdateProfileBodySchema = registry.register(
  'UpdateProfileBody',
  z
    .object({
      fullName: fullNameSchema.optional().openapi({ description: '2–100 characters.' }),
      preferredLanguage: languageSchema.optional(),
      email: emailSchema.nullable().optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
      // An empty PATCH is a client bug, not a no-op success: answering 200
      // would let the client believe a change it never sent was saved.
      if (
        body.fullName === undefined &&
        body.preferredLanguage === undefined &&
        body.email === undefined
      ) {
        ctx.addIssue({ code: 'custom', path: [], params: { rule: 'required' } });
      }
    })
    .openapi({
      description:
        'Partial profile update. At least one field is required. The phone ' +
        'number and role cannot be changed here.',
      additionalProperties: false,
    }),
);
export type UpdateProfileBody = z.infer<typeof UpdateProfileBodySchema>;

export const AdminUserStatusBodySchema = registry.register(
  'AdminUserStatusBody',
  z
    .object({
      status: z
        .enum(['active', 'suspended'])
        .openapi({ description: 'The status to move the account to.' }),
      reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .openapi({
          description:
            'Why the change is being made. Required, and recorded verbatim in ' +
            'the audit log, so it must not contain secrets.',
        }),
    })
    .strict()
    .openapi({
      description: 'Suspend or reactivate an account, with the reason for the audit log.',
      additionalProperties: false,
    }),
);
export type AdminUserStatusBody = z.infer<typeof AdminUserStatusBodySchema>;

export const AdminUserStatusResponseSchema = registry.register(
  'AdminUserStatusResponse',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      status: z.enum(['active', 'suspended']),
    })
    .openapi({
      description:
        'The account after the change. Deliberately not the full profile: an ' +
        'admin changing a status does not need the user’s phone or email.',
      additionalProperties: false,
    }),
);
export type AdminUserStatusResponse = z.infer<typeof AdminUserStatusResponseSchema>;
