import { USER_ROLES } from '@etarkari/shared/enums';
// Registry first: importing it installs `.openapi()` on schemas created
// afterwards (see §17.6 of docs/phase2-notes.md).
import { registry, z } from '../registry.js';
import { otpCodeSchema, phoneSchema } from '../../auth/phone.schema.js';
import { checkPasswordPolicy } from '../../crypto/password-policy.js';

/**
 * Console auth (T2.13) request and response schemas.
 *
 * These objects are both the runtime validation and the published document
 * (ADR 0005). Two shapes deserve a note:
 *
 *   - **No response schema contains a token pair.** Console sessions travel
 *     in httpOnly cookies (D10); the body carries the user and the access
 *     lifetime only. The one token-shaped value a body may carry is an
 *     `mfaToken`/`enrollToken`, which is not a session and cannot be used
 *     as one.
 *   - **Password policy is checked at the object level**, with the phone in
 *     context, so `password_contains_phone` can fire. The field schema alone
 *     cannot see the phone; checking in both places would report every other
 *     rule twice. Validation runs before any OTP is consumed, so a weak
 *     password is a fixable 422 that does not burn the code.
 */

const languageSchema = z.enum(['en', 'ne']);

/** A password being set. Policy is enforced by the containing object. */
const newPasswordSchema = z
  .string()
  .max(1024)
  .openapi({
    description:
      'The new password. Policy: 10–128 characters, not a common password, ' +
      'not containing the account phone number, no long repeated or ' +
      'sequential runs. Failures are 422 with one rule per problem.',
  });

/** A password being presented. Never policy-checked; only length-bounded. */
const presentedPasswordSchema = z
  .string()
  .min(1)
  .max(1024)
  .openapi({ description: 'The account password. A wrong value is 401 `INVALID_CREDENTIALS`.' });

const emailSchema = z.string().trim().max(254).pipe(z.email()).openapi({
  description: 'Email address. Compared case-insensitively.',
  example: 'owner@shop.example',
});

const fullNameSchema = z.string().trim().min(2).max(100);

/** Adds one validation issue per password-policy rule the candidate breaks. */
function checkPolicy(
  ctx: z.core.$RefinementCtx,
  field: string,
  password: string,
  phone?: string,
): void {
  for (const rule of checkPasswordPolicy(password, phone ? { phone } : {})) {
    ctx.addIssue({ code: 'custom', path: [field], params: { rule } });
  }
}

export const ConsoleRegisterBodySchema = registry.register(
  'ConsoleRegisterBody',
  z
    .object({
      phone: phoneSchema.openapi({
        description: 'Nepali mobile number the signup code was sent to.',
        example: '+9779812345678',
      }),
      code: otpCodeSchema.openapi({
        description: 'The six-digit `signup` code from `POST /auth/otp/request`.',
      }),
      fullName: fullNameSchema.openapi({ description: 'The store owner’s name.' }),
      email: emailSchema.openapi({
        description:
          'Required login identifier, with phone. Verified when the signup ' +
          'code is sent by email (the working channel).',
      }),
      channel: z.enum(['email', 'sms']).optional().openapi({
        description: 'Channel the signup code was sent on. Defaults to email.',
      }),
      password: newPasswordSchema,
    })
    .strict()
    .superRefine((body, ctx) => checkPolicy(ctx, 'password', body.password, body.phone))
    .openapi({
      description: 'Register a store owner with a verified phone and a password.',
      additionalProperties: false,
    }),
);
export type ConsoleRegisterBody = z.infer<typeof ConsoleRegisterBodySchema>;

export const ConsoleLoginBodySchema = registry.register(
  'ConsoleLoginBody',
  z
    .object({
      identifier: z.string().trim().min(1).max(254).openapi({
        description: 'Email address or Nepali mobile number, in any accepted spelling.',
      }),
      password: presentedPasswordSchema,
    })
    .strict()
    .openapi({ description: 'Sign in to the console.', additionalProperties: false }),
);
export type ConsoleLoginBody = z.infer<typeof ConsoleLoginBodySchema>;

const purposeTokenSchema = (description: string) =>
  z.string().trim().min(1).max(2048).openapi({ description });

export const ConsoleLoginTotpBodySchema = registry.register(
  'ConsoleLoginTotpBody',
  z
    .object({
      mfaToken: purposeTokenSchema(
        'The short-lived token from a login that answered `mfaRequired`. ' +
          'It is not a session and cannot be used as an access token.',
      ),
      code: otpCodeSchema.optional().openapi({
        description: 'The six-digit authenticator code. Exactly one of `code` / `recoveryCode`.',
      }),
      recoveryCode: z.string().trim().min(1).max(64).optional().openapi({
        description:
          'A single-use recovery code from enrollment. Exactly one of `code` / `recoveryCode`.',
      }),
    })
    .strict()
    .superRefine((body, ctx) => {
      const provided = [body.code, body.recoveryCode].filter((v) => v !== undefined).length;
      if (provided !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['code'],
          params: { rule: provided === 0 ? 'required' : 'not_allowed' },
        });
      }
    })
    .openapi({
      description: 'Complete a login that requires a second factor.',
      additionalProperties: false,
    }),
);
export type ConsoleLoginTotpBody = z.infer<typeof ConsoleLoginTotpBodySchema>;

export const TotpEnrollStartBodySchema = registry.register(
  'TotpEnrollStartBody',
  z
    .object({
      enrollToken: purposeTokenSchema(
        'The token from a login that answered `mfaEnrollmentRequired`. ' +
          'Omit it when calling with an existing session (cookie or bearer).',
      ).optional(),
      password: presentedPasswordSchema.optional().openapi({
        description:
          'Required only when rotating an already-enabled factor: the account ' +
          'password, re-proved so a stolen session alone cannot replace MFA. ' +
          'Omit for first-time enrollment.',
      }),
      code: otpCodeSchema.optional().openapi({
        description:
          'Required only when rotating an already-enabled factor: a current ' +
          'code from the existing authenticator. Exactly one of `code` / ' +
          '`recoveryCode`. Omit for first-time enrollment.',
      }),
      recoveryCode: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .openapi({
          description:
            'Rotation alternative to `code`: one unused recovery code from the ' +
            'existing enrollment. It is consumed. Exactly one of `code` / ' +
            '`recoveryCode`.',
        }),
    })
    .strict()
    .superRefine((body, ctx) => {
      if (body.code !== undefined && body.recoveryCode !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['code'],
          params: { rule: 'not_allowed' },
        });
      }
    })
    .default({})
    .openapi({
      description:
        'Start (or restart) TOTP enrollment. Returns the secret exactly once. ' +
        'Rotating an enabled factor additionally requires `password` plus ' +
        '`code` or `recoveryCode` for the current factor.',
      additionalProperties: false,
    }),
);
export type TotpEnrollStartBody = z.infer<typeof TotpEnrollStartBodySchema>;

export const TotpEnrollConfirmBodySchema = registry.register(
  'TotpEnrollConfirmBody',
  z
    .object({
      code: otpCodeSchema.openapi({
        description:
          'The six-digit code from the authenticator app, proving the secret was stored.',
      }),
      enrollToken: purposeTokenSchema(
        'The same enrollment token used to start. Omit it when confirming with an existing session.',
      ).optional(),
    })
    .strict()
    .openapi({
      description:
        'Confirm TOTP enrollment. The spec table lists only `code`; ' +
        '`enrollToken` is required in the no-session flow because otherwise ' +
        'the request names no account.',
      additionalProperties: false,
    }),
);
export type TotpEnrollConfirmBody = z.infer<typeof TotpEnrollConfirmBodySchema>;

/** Refresh and logout take no fields; the cookies are the whole contract. */
export const ConsoleEmptyBodySchema = registry.register(
  'ConsoleEmptyBody',
  z
    .object({})
    .strict()
    .default({})
    .openapi({ description: 'No fields.', additionalProperties: false }),
);
export type ConsoleEmptyBody = z.infer<typeof ConsoleEmptyBodySchema>;

export const ConsolePasswordResetBodySchema = registry.register(
  'ConsolePasswordResetBody',
  z
    .object({
      phone: phoneSchema.optional().openapi({
        description: 'The console account’s phone (sms channel).',
        example: '+9779812345678',
      }),
      email: emailSchema.optional().openapi({
        description: 'The console account’s email (email channel, the working one).',
      }),
      channel: z.enum(['email', 'sms']).optional().openapi({
        description: 'Channel the reset code was sent on. Defaults to email when email present.',
      }),
      code: otpCodeSchema.openapi({
        description: 'The six-digit `reset_password` code from `POST /auth/otp/request`.',
      }),
      newPassword: newPasswordSchema,
    })
    .strict()
    .superRefine((body, ctx) => {
      const channel = body.channel ?? (body.email ? 'email' : 'sms');
      if (channel === 'email' && body.email === undefined) {
        ctx.addIssue({ code: 'custom', path: ['email'], params: { rule: 'required' } });
      }
      if (channel === 'sms' && body.phone === undefined) {
        ctx.addIssue({ code: 'custom', path: ['phone'], params: { rule: 'required' } });
      }
      checkPolicy(ctx, 'newPassword', body.newPassword, body.phone);
    })
    .openapi({
      description:
        'Reset a console password with an email or SMS code. Revokes every session; ' +
        'sign in again with the new password afterwards.',
      additionalProperties: false,
    }),
);
export type ConsolePasswordResetBody = z.infer<typeof ConsolePasswordResetBodySchema>;

export const ConsolePasswordChangeBodySchema = registry.register(
  'ConsolePasswordChangeBody',
  z
    .object({
      currentPassword: presentedPasswordSchema,
      newPassword: newPasswordSchema,
    })
    .strict()
    .superRefine((body, ctx) => checkPolicy(ctx, 'newPassword', body.newPassword))
    .openapi({
      description:
        'Change the signed-in console user’s password. Every other session ' +
        'is revoked; this one continues.',
      additionalProperties: false,
    }),
);
export type ConsolePasswordChangeBody = z.infer<typeof ConsolePasswordChangeBodySchema>;

/** The console user as the client may see it. The phone is masked, always. */
export const ConsoleAuthUserSchema = registry.register(
  'ConsoleAuthUser',
  z
    .object({
      id: z.string().uuid(),
      role: z.enum(USER_ROLES),
      fullName: z.string(),
      phone: z
        .string()
        .describe('Masked, e.g. `+977********678`. The full number is never returned.'),
      email: z.string().nullable().describe('The account email, or null when none is set.'),
      preferredLanguage: languageSchema,
      status: z.enum(['pending_verification', 'active', 'suspended', 'deleted']),
    })
    .openapi({ description: 'The signed-in console user.', additionalProperties: false }),
);
export type ConsoleAuthUser = z.infer<typeof ConsoleAuthUserSchema>;

/**
 * A completed console login. The session itself is in `Set-Cookie` headers
 * (`et_at`, `et_rt`, `et_csrf`); the body never carries a token.
 */
export const ConsoleSessionResponseSchema = registry.register(
  'ConsoleSessionResponse',
  z
    .object({
      user: ConsoleAuthUserSchema,
      expiresIn: z
        .number()
        .int()
        .positive()
        .describe('Access-cookie lifetime in seconds. Refresh before it lapses.'),
    })
    .openapi({
      description: 'A session was issued in cookies; this is who it belongs to.',
      additionalProperties: false,
    }),
);
export type ConsoleSessionResponse = z.infer<typeof ConsoleSessionResponseSchema>;

export const ConsoleMfaRequiredResponseSchema = registry.register(
  'ConsoleMfaRequiredResponse',
  z
    .object({
      mfaRequired: z.literal(true),
      mfaToken: z
        .string()
        .describe('Five-minute token for `POST /auth/console/login/totp`. No session exists yet.'),
    })
    .openapi({
      description: 'The password was correct; a second factor is owed. No cookies are set.',
      additionalProperties: false,
    }),
);
export type ConsoleMfaRequiredResponse = z.infer<typeof ConsoleMfaRequiredResponseSchema>;

export const ConsoleMfaEnrollmentRequiredResponseSchema = registry.register(
  'ConsoleMfaEnrollmentRequiredResponse',
  z
    .object({
      mfaEnrollmentRequired: z.literal(true),
      enrollToken: z
        .string()
        .describe('Ten-minute token for the TOTP enrollment endpoints. No session exists yet.'),
    })
    .openapi({
      description:
        'An admin with no confirmed second factor must enroll one before ' +
        'any session is issued. No cookies are set.',
      additionalProperties: false,
    }),
);
export type ConsoleMfaEnrollmentRequiredResponse = z.infer<
  typeof ConsoleMfaEnrollmentRequiredResponseSchema
>;

/** Login answers exactly one of these three shapes. */
export const ConsoleLoginResponseSchema = registry.register(
  'ConsoleLoginResponse',
  z.union([
    ConsoleSessionResponseSchema,
    ConsoleMfaRequiredResponseSchema,
    ConsoleMfaEnrollmentRequiredResponseSchema,
  ]),
);
export type ConsoleLoginResponse = z.infer<typeof ConsoleLoginResponseSchema>;

export const TotpEnrollStartResponseSchema = registry.register(
  'TotpEnrollStartResponse',
  z
    .object({
      otpauthUri: z
        .string()
        .describe('`otpauth://` URI to render as a QR code for the authenticator app.'),
      secretBase32: z
        .string()
        .describe(
          'The same secret in base32, for manual entry. Shown once; the ' +
            'server stores it encrypted and never returns it again.',
        ),
    })
    .openapi({
      description: 'A fresh, unconfirmed TOTP secret. Confirm with a code to enable it.',
      additionalProperties: false,
    }),
);
export type TotpEnrollStartResponse = z.infer<typeof TotpEnrollStartResponseSchema>;

export const TotpEnrollConfirmResponseSchema = registry.register(
  'TotpEnrollConfirmResponse',
  z
    .object({
      user: ConsoleAuthUserSchema,
      expiresIn: z.number().int().positive(),
      recoveryCodes: z
        .array(z.string())
        .length(10)
        .describe('Ten single-use recovery codes, shown once. Only HMAC hashes are stored.'),
    })
    .openapi({
      description:
        'Enrollment confirmed and a session issued in cookies. Store the ' +
        'recovery codes somewhere safe; they cannot be shown again.',
      additionalProperties: false,
    }),
);
export type TotpEnrollConfirmResponse = z.infer<typeof TotpEnrollConfirmResponseSchema>;
