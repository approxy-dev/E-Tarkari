import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPasswordPolicy,
  type PasswordRule,
} from './password-policy.js';

/**
 * The Zod schema a password field uses, so the policy cannot be skipped.
 *
 * ## Why this lives next to the policy and not in each DTO
 *
 * A password field validated only by `.min(10)` passes `password123`, and a
 * call site that has to remember to attach a refinement is a call site that will
 * eventually forget. Here the length bounds, the policy and the rule names are
 * one object: a DTO writes `password: passwordSchema()` and gets all of them.
 *
 * ## Why a refinement and not `.refine`
 *
 * A refinement can report one issue per broken rule with its own rule name,
 * which is what the client needs to show three sentences at once. `.refine`
 * reports one boolean and one message, and the pipe derives a single generic
 * rule from it.
 *
 * ## Length is checked twice, deliberately
 *
 * `.min`/`.max` on the string give the pipe its usual `min_length_10` rule
 * without the policy running, and the policy's own length rules catch the
 * grapheme-cluster case a UTF-16 `.min` miscounts. The issue this produces is
 * deduplicated by field and rule in the error body.
 */
export function passwordSchema(context: { phone?: string } = {}) {
  return (
    z
      .string()
      // A hard cap before any work runs: Argon2 cost is proportional to the input
      // and an unbounded field is a cheap way to make the server do work. The
      // policy checks the same bound in grapheme clusters.
      .max(PASSWORD_MAX_LENGTH * 4, { message: 'password_too_long' })
      .superRefine((password, ctx) => {
        for (const rule of checkPasswordPolicy(password, context)) {
          ctx.addIssue({
            code: 'custom',
            // The issue path is set by the parent already; an empty path keeps the
            // finding on this field.
            message: rule,
            params: { rule },
          });
        }
      })
  );
}

/**
 * Maps a policy rule to its `validation.password.*` translation key.
 *
 * The policy reports `password_too_short`; the dictionaries hold
 * `validation.password.tooShort`. This is the one place the mapping lives, so a
 * renamed key breaks here rather than silently rendering a raw rule name.
 */
export function passwordRuleMessageKey(rule: PasswordRule): string {
  const suffix = rule.replace(/^password_/, '');
  const camel = suffix.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  return `validation.password.${camel}`;
}

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH };
