import { PUBLIC_OTP_PURPOSES } from '@etarkari/shared/constants';
import { USER_ROLES } from '@etarkari/shared/enums';
import { registry, z } from '../registry.js';
import {
  checkOtpIdentifier,
  emailSchema,
  identifierSchema,
  otpCodeSchema,
  phoneSchema,
} from '../../auth/phone.schema.js';

/**
 * Mobile auth (T2.12) request and response schemas.
 *
 * These objects are both the runtime validation (the controller passes them to
 * `ZodValidationPipe`) and the published document (ADR 0005), so a field the
 * API rejects cannot be documented as accepted, or the reverse.
 *
 * Two deliberate narrowings of the spec table, both enforced here so the OTP is
 * never spent on a request that cannot succeed:
 *
 *   - `POST /auth/otp/verify` accepts only `signup` and `login`.
 *     `reset_password` is requestable (the console reset flow in T2.13 consumes
 *     it), but a mobile verify that minted a session from a reset code would
 *     collapse the purpose separation the OTP hash is built on: a code issued
 *     to reset a password would become a login credential. It is a 422 here.
 *   - Signup-only fields (`fullName`, `role`, `preferredLanguage`) are
 *     required for `signup` and rejected for `login`. Silently ignoring a
 *     `role` sent on login would let a client believe it had changed something
 *     the server never looked at; rejecting it before the OTP is consumed lets
 *     the client fix the request and reuse the same code.
 */

const languageSchema = z.enum(['en', 'ne']);

/** A refresh token as presented by the client. Never echoed back in an error. */
const refreshTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .openapi({
    description:
      'The opaque refresh token issued by a previous verify or refresh. ' +
      'An unknown or expired value is `REFRESH_INVALID`, not a validation error, ' +
      'so any non-empty string is accepted here and judged by the session service.',
  });

export const OtpRequestBodySchema = registry.register(
  'OtpRequestBody',
  z
    .object({
      identifier: identifierSchema.optional().openapi({
        description:
          'Single Email-or-phone identifier. Containing `@` sends an email ' +
          'code (the selected flow: signup and login codes go to email); ' +
          'a phone number selects the dormant WhatsApp channel, which ' +
          'answers not_available until configured. phone/email/channel ' +
          'below remain for existing clients.',
        example: 'user@example.com',
      }),
      phone: phoneSchema.optional().openapi({
        description:
          'Nepali mobile number. Required for channel=sms/whatsapp without ' +
          'identifier. Normalized to E.164.',
        example: '+9779812345678',
      }),
      email: emailSchema.optional().openapi({
        description: 'Email address. Required for channel=email without identifier.',
        example: 'user@example.com',
      }),
      channel: z
        .enum(['email', 'sms', 'whatsapp'])
        .optional()
        .openapi({
          description:
            'Verification channel. Email works now; whatsapp works once the ' +
            'Meta WhatsApp variables are configured (otherwise the request ' +
            'is refused channel=not_available); sms is disabled until ' +
            'SMS_VERIFICATION_ENABLED=true with a live provider.',
        }),
      purpose: z.enum(PUBLIC_OTP_PURPOSES).openapi({
        description:
          'Why the code is being issued. `change_phone` is not public: it is ' +
          'issued to an authenticated user from the profile flow.',
      }),
      language: languageSchema.optional().openapi({
        description: 'Language for the SMS. Defaults to Nepali (`ne`).',
      }),
    })
    .strict()
    .superRefine((body, ctx) => checkOtpIdentifier(body, ctx))
    .openapi({
      description: 'Request a one-time code by email, WhatsApp or SMS.',
      additionalProperties: false,
    }),
);
export type OtpRequestBody = z.infer<typeof OtpRequestBodySchema>;

export const OtpRequestResponseSchema = registry.register(
  'OtpRequestResponse',
  z
    .object({
      ok: z.literal(true),
      resendAfterSeconds: z
        .number()
        .int()
        .nonnegative()
        .describe('Seconds to wait before requesting another code for this phone and purpose.'),
    })
    .openapi({
      description:
        'Identical whether or not an account exists for the phone, whether a code ' +
        'was actually sent, and whether the resend cooldown is active. Any ' +
        'difference would be an account-enumeration oracle.',
      additionalProperties: false,
    }),
);
export type OtpRequestResponse = z.infer<typeof OtpRequestResponseSchema>;

export const OtpVerifyBodySchema = registry.register(
  'OtpVerifyBody',
  z
    .object({
      identifier: identifierSchema.optional().openapi({
        description:
          'Single Email-or-phone identifier the code was sent to. Signup ' +
          'codes go to email only, so at signup this is the email (with ' +
          '`phone` also required); a phone identifier is the dormant ' +
          'WhatsApp login path.',
        example: 'user@example.com',
      }),
      phone: phoneSchema.optional().openapi({
        description:
          'Mobile number. Required at signup (stored format-validated, ' +
          'unverified — the code goes to the email).',
        example: '+9779812345678',
      }),
      email: emailSchema.optional().openapi({
        description: 'Email address. Required at signup; the code is sent here.',
        example: 'user@example.com',
      }),
      channel: z
        .enum(['email', 'sms', 'whatsapp'])
        .optional()
        .openapi({
          description:
            'Channel the code was sent on. With identifier it must agree ' +
            'with the identifier kind; without, defaults to email when ' +
            'email is present, else sms.',
        }),
      purpose: z.enum(['signup', 'login']).openapi({
        description:
          '`signup` creates a customer or rider account; `login` signs an existing ' +
          'one in. `reset_password` codes are consumed by the console password ' +
          'reset, not here, and are rejected with 422.',
      }),
      code: otpCodeSchema.openapi({ description: 'The six-digit code that was sent.' }),
      fullName: z.string().trim().min(2).max(100).optional().openapi({
        description: 'Optional for `signup` (defaults to ""); rejected for `login`.',
      }),
      role: z
        .enum(['customer', 'rider'])
        .optional()
        .openapi({
          description:
            'Required for `signup`; rejected for `login`. Only `customer` and ' +
            '`rider` may self-register here — `admin`, `store_owner` and ' +
            '`store_staff` are a 422, never a created account.',
        }),
      preferredLanguage: languageSchema.optional().openapi({
        description: 'Signup only. Defaults to Nepali (`ne`), the database default.',
      }),
      deviceInfo: z.string().trim().max(255).optional().openapi({
        description: 'Free-text device label stored with the session, e.g. "Pixel 8".',
      }),
    })
    .strict()
    .superRefine((body, ctx) => {
      checkOtpIdentifier(body, ctx);
      if (body.purpose === 'signup') {
        // Registration requires email + mobile; the code goes to
        // the email only and the phone is stored unverified. No
        // phone-code channel is selected at signup.
        const identifierIsEmail = body.identifier?.includes('@') ?? false;
        const channel =
          body.channel ??
          (body.identifier
            ? identifierIsEmail
              ? 'email'
              : 'whatsapp'
            : body.email
              ? 'email'
              : 'sms');
        if (channel !== 'email') {
          ctx.addIssue({ code: 'custom', path: ['channel'], params: { rule: 'not_allowed' } });
        }
        if (!identifierIsEmail && body.email === undefined) {
          ctx.addIssue({ code: 'custom', path: ['email'], params: { rule: 'required' } });
        }
        if (body.phone === undefined) {
          ctx.addIssue({ code: 'custom', path: ['phone'], params: { rule: 'required' } });
        }
        if (body.role === undefined) {
          ctx.addIssue({ code: 'custom', path: ['role'], params: { rule: 'required' } });
        }
        return;
      }
      // Login: the account already has a name, a role and a language. Accepting
      // these fields and ignoring them would be a silent no-op a client could
      // mistake for an update.
      for (const field of ['fullName', 'role', 'preferredLanguage'] as const) {
        if (body[field] !== undefined) {
          ctx.addIssue({ code: 'custom', path: [field], params: { rule: 'not_allowed' } });
        }
      }
    })
    .openapi({
      description: 'Exchange a one-time code for a session.',
      additionalProperties: false,
    }),
);
export type OtpVerifyBody = z.infer<typeof OtpVerifyBodySchema>;

/** The user as the mobile client may see it. The phone is masked, always. */
export const MobileAuthUserSchema = registry.register(
  'MobileAuthUser',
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
    .openapi({ description: 'The signed-in user.', additionalProperties: false }),
);
export type MobileAuthUser = z.infer<typeof MobileAuthUserSchema>;

const tokenPairShape = {
  accessToken: z.string().describe('Bearer access token. Short-lived; see `expiresIn`.'),
  refreshToken: z
    .string()
    .describe('Opaque refresh token. Rotates on every use; store the newest one.'),
  expiresIn: z.number().int().positive().describe('Access-token lifetime in seconds.'),
};

export const TokenPairResponseSchema = registry.register(
  'TokenPairResponse',
  z.object(tokenPairShape).openapi({
    description: 'A fresh token pair. The previous refresh token is now revoked.',
    additionalProperties: false,
  }),
);
export type TokenPairResponse = z.infer<typeof TokenPairResponseSchema>;

export const MobileAuthResponseSchema = registry.register(
  'MobileAuthResponse',
  z
    .object({ ...tokenPairShape, user: MobileAuthUserSchema })
    .openapi({ description: 'A session and the user it belongs to.', additionalProperties: false }),
);
export type MobileAuthResponse = z.infer<typeof MobileAuthResponseSchema>;

export const RefreshBodySchema = registry.register(
  'RefreshBody',
  z
    .object({ refreshToken: refreshTokenSchema })
    .strict()
    .openapi({ description: 'Rotate a refresh token.', additionalProperties: false }),
);
export type RefreshBody = z.infer<typeof RefreshBodySchema>;

export const LogoutBodySchema = registry.register(
  'LogoutBody',
  z
    .object({
      refreshToken: refreshTokenSchema.optional().openapi({
        description:
          'Optional. The session named by the access token is always ended; a ' +
          'refresh token belonging to the same user ends that session too. A ' +
          'token belonging to someone else is ignored.',
      }),
      pushToken: z
        .string()
        .trim()
        .min(1)
        .max(4096)
        .optional()
        .openapi({
          description:
            'Optional. The device push token to unregister for this user, so the ' +
            'next person to sign in on this device does not receive the previous ' +
            "user's notifications.",
        }),
    })
    .strict()
    // A logout with no body at all is the common case, and it must not be a
    // 422: the client is trying to end a session, possibly with a token that
    // is about to stop working.
    .default({})
    .openapi({ description: 'End the current session.', additionalProperties: false }),
);
export type LogoutBody = z.infer<typeof LogoutBodySchema>;

/** `logout-all` takes no fields; an empty or absent body is the whole contract. */
export const LogoutAllBodySchema = registry.register(
  'LogoutAllBody',
  z.object({}).strict().default({}).openapi({
    description: 'No fields. Ends every session of the caller.',
    additionalProperties: false,
  }),
);
export type LogoutAllBody = z.infer<typeof LogoutAllBodySchema>;
