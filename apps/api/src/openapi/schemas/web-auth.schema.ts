import { registry, z } from '../registry.js';
import { emailSchema, otpCodeSchema, phoneSchema } from '../../auth/phone.schema.js';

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
      phone: phoneSchema.optional().openapi({
        description: 'Mobile number. Required at signup (with email) and for sms login.',
        example: '+9779812345678',
      }),
      email: emailSchema.optional().openapi({
        description: 'Email address. Required at signup (with phone) and for email login.',
        example: 'user@example.com',
      }),
      channel: z.enum(['email', 'sms']).optional().openapi({
        description: 'Channel the code was sent on.',
      }),
      purpose: z.enum(['signup', 'login']).openapi({
        description:
          '`signup` creates a customer account; `login` signs an existing ' +
          'customer in. The code must have been requested for the same ' +
          'purpose via `POST /auth/otp/request`.',
      }),
      code: otpCodeSchema.openapi({ description: 'The six-digit code from the SMS.' }),
      fullName: z
        .string()
        .trim()
        .min(2)
        .max(100)
        .optional()
        .openapi({ description: 'Required for `signup`; rejected for `login`.' }),
      preferredLanguage: languageSchema.optional().openapi({
        description: 'Signup only. Defaults to Nepali (`ne`), the database default.',
      }),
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
      if (body.purpose === 'signup') {
        if (body.phone === undefined) {
          ctx.addIssue({ code: 'custom', path: ['phone'], params: { rule: 'required' } });
        }
        if (body.email === undefined) {
          ctx.addIssue({ code: 'custom', path: ['email'], params: { rule: 'required' } });
        }
        if (body.fullName === undefined) {
          ctx.addIssue({ code: 'custom', path: ['fullName'], params: { rule: 'required' } });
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
