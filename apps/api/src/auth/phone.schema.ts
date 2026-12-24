// `z` from the OpenAPI registry, not from `zod` directly: importing the
// registry is what installs `.openapi()`, and it only installs it on schemas
// created afterwards — measured: a schema built before the extension runs
// has no `.openapi` method, which is how the mobile-auth document failed to
// build when this file was imported first.
import { z } from '../openapi/registry.js';
import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import { resolveOtpIdentifier } from './otp-identifier.js';

/**
 * A Nepali mobile number, normalized to E.164.
 *
 * ## Why the transform does the validation
 *
 * `normalizeNepaliPhone` already decides what is a valid Nepali mobile number,
 * and it is the same function the database-facing code uses. A Zod regex beside
 * it would be a second definition to keep in step, and the two would disagree
 * the moment someone adjusts one. The schema is therefore a thin wrapper: it
 * runs the real normalizer and reports a failure as a validation issue.
 *
 * ## What the client sees
 *
 * The output is `+97798XXXXXXXX`, so every downstream module (users, orders,
 * OTP rows) receives the one canonical form and never has to normalize again.
 * The error is `invalidPhone`, whose text names the accepted shape rather than
 * the regex, because "must match ^(?:\+?977)?(?:98|97|96)\d{8}$" is not a
 * sentence a person can act on.
 */
export const phoneSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    if (value === '') {
      ctx.addIssue({ code: 'custom', params: { rule: 'phone_required' } });
      return;
    }
    if (normalizeNepaliPhone(value) === null) {
      ctx.addIssue({ code: 'custom', params: { rule: 'phone_invalid' } });
    }
  })
  .transform((value) => normalizeNepaliPhone(value) ?? value);

/** A code as the user types it: exactly six ASCII digits. */
export const otpCodeSchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    // `superRefine` rather than `.regex()`: Zod 4's `regex` accepts a message but
    // not `params`, and the rule name is what reaches the client. A custom issue
    // carries it in `params`, which `ZodValidationPipe` reads.
    if (!/^[0-9]{6}$/.test(value)) {
      ctx.addIssue({ code: 'custom', params: { rule: 'otp_format' } });
    }
  });

/**
 * The message key for each rule this module can emit.
 *
 * Same contract as `passwordRuleMessageKey`: the pipe passes `params.rule`
 * through, and the client turns it into a sentence. The mapping lives beside the
 * schema so a new rule cannot be added without a message.
 */
const PHONE_MESSAGES: Record<string, string> = {
  phone_required: 'validation.invalidPhone',
  phone_invalid: 'validation.invalidPhone',
  otp_format: 'validation.invalidOtp',
};

export function phoneRuleMessageKey(rule: string): string {
  return PHONE_MESSAGES[rule] ?? 'validation.invalidPhone';
}

/** An email address, normalized to lowercase (users.email is CITEXT). */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((value, ctx) => {
    if (value === '') {
      ctx.addIssue({ code: 'custom', params: { rule: 'email_required' } });
      return;
    }
    if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      ctx.addIssue({ code: 'custom', params: { rule: 'email_invalid' } });
    }
  });

/**
 * The single Email-or-phone identifier (Boss's auth redesign).
 *
 * Containing `@` means email (email OTP, the selected flow);
 * anything else is a phone number (WhatsApp OTP, dormant behind
 * config). Kept as the raw string here — resolution
 * and normalization live in `resolveOtpIdentifier`, shared with the
 * services so the schema and the service cannot disagree about
 * which channel an identifier selects.
 */
export const identifierSchema = z.string().trim().min(1).max(254);

/**
 * Adds one validation issue per identifier-resolution problem.
 * Used by the mobile/web OTP body schemas' `superRefine`.
 */
export function checkOtpIdentifier(
  body: {
    identifier?: string;
    phone?: string;
    email?: string;
    channel?: 'sms' | 'email' | 'whatsapp';
  },
  ctx: z.core.$RefinementCtx,
): void {
  const resolution = resolveOtpIdentifier(body);
  if (resolution.ok) return;
  for (const field of resolution.fields) {
    ctx.addIssue({ code: 'custom', path: [field.field], params: { rule: field.rule } });
  }
}
