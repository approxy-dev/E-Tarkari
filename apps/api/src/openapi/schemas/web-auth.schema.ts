import { registry, z } from '../registry.js';
import {
  checkOtpIdentifier,
  emailSchema,
  identifierSchema,
  otpCodeSchema,
  phoneSchema,
} from '../../auth/phone.schema.js';

/**
 * Customer web auth (T8.02) request and response schemas.
 *
 * The mirror of the console schemas for the storefront surface: no response
 * schema contains a token pair (the session travels in httpOnly cookies,
 * the body carries the user and the access lifetime), and the verify body
 * is the mobile OTP verify narrowed to this surface — no `role` field at
 * all, because web signup is always a customer (riders use the mobile
 * app), and no `deviceInfo`, because a browser session's label would be
 * user-agent prose nobody reads. A `role` sent anyway is a strict-object
 * 422 before the OTP is consumed, like every other shape error.
 *
 * OTP *request* has no web variant: `POST /auth/otp/request` already
 * carries the cooldown, daily caps and anti-enumeration behaviour, and a
 * second endpoint would be a second budget to split. The login page asks
 * for a `signup` or `login` code there and verifies it here.
 */

const languageSchema = z.enum(['en', 'ne']);

export const WebOtpVerifyBodySchema = registry.register(
  'WebOtpVerifyBody',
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
      channel: z.enum(['email', 'sms', 'whatsapp']).optional().openapi({
        description: 'Channel the code was sent on.',
      }),
      purpose: z.enum(['signup', 'login']).openapi({
        description:
          '`signup` creates a customer account; `login` signs an existing ' +
          'customer in. The code must have been requested for the same ' +
          'purpose via `POST /auth/otp/request`.',
      }),
      code: otpCodeSchema.openapi({ description: 'The six-digit code that was sent.' }),
      fullName: z.string().trim().min(2).max(100).optional().openapi({
        description: 'Optional for `signup` (defaults to ""); rejected for `login`.',
      }),
      preferredLanguage: languageSchema.optional().openapi({
        description: 'Signup only. Defaults to Nepali (`ne`), the database default.',
      }),
    })
    .strict()
    .superRefine((body, ctx) => {
      checkOtpIdentifier(body, ctx);
      if (body.purpose === 'signup') {
        // Registration requires email + mobile; the code goes to
        // the email only and the phone is stored unverified.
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
        return;
      }
      for (const field of ['fullName', 'preferredLanguage'] as const) {
        if (body[field] !== undefined) {
          ctx.addIssue({ code: 'custom', path: [field], params: { rule: 'not_allowed' } });
        }
      }
    })
    .openapi({
      description: 'Exchange a one-time code for a customer web session (cookies).',
      additionalProperties: false,
    }),
);
export type WebOtpVerifyBody = z.infer<typeof WebOtpVerifyBodySchema>;

/** Refresh and logout take no fields; the cookies are the whole contract. */
export const WebEmptyBodySchema = registry.register(
  'WebEmptyBody',
  z
    .object({})
    .strict()
    .default({})
    .openapi({ description: 'No fields.', additionalProperties: false }),
);
export type WebEmptyBody = z.infer<typeof WebEmptyBodySchema>;

/** The customer as the web store may see them. The phone is masked, always. */
export const WebAuthUserSchema = registry.register(
  'WebAuthUser',
  z
    .object({
      id: z.string().uuid(),
      role: z.literal('customer').describe('Always `customer`: this surface serves no other role.'),
      fullName: z.string(),
      phone: z
        .string()
        .describe('Masked, e.g. `+977********678`. The full number is never returned here.'),
      email: z.string().nullable().describe('The account email, or null when none is set.'),
      preferredLanguage: languageSchema,
      status: z.enum(['pending_verification', 'active', 'suspended', 'deleted']),
    })
    .openapi({ description: 'The signed-in customer.', additionalProperties: false }),
);
export type WebAuthUser = z.infer<typeof WebAuthUserSchema>;

/**
 * A completed web login or refresh. The session itself is in `Set-Cookie`
 * headers (`et_at`, `et_rt` scoped to the web auth routes, `et_csrf`); the
 * body never carries a token.
 */
export const WebSessionResponseSchema = registry.register(
  'WebSessionResponse',
  z
    .object({
      user: WebAuthUserSchema,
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
export type WebSessionResponse = z.infer<typeof WebSessionResponseSchema>;
