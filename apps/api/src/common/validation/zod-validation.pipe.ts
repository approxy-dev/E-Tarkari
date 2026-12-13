import { Injectable, type PipeTransform } from '@nestjs/common';
import type { ValidationFieldError } from '@etarkari/shared/constants';
import { type z } from 'zod';
import { Errors } from '../errors/app-error.js';

/**
 * Runs a Zod schema against a request part and turns a failure into
 * `VALIDATION_ERROR` with one `{ field, rule }` pair per issue.
 *
 * Two rules drive the whole design:
 *
 *   1. **Never echo the submitted value.** A validation error is the single
 *      easiest place to leak a password, an OTP or a phone number into a log,
 *      a client-side error reporter or a support ticket. Zod's issue objects
 *      carry the received input in `issue.input` and put the value into some
 *      messages; neither is used here. Only the field path and a rule taken
 *      from `issue.code` travel.
 *   2. **The field path is the JSON path the client sent**, joined with dots, so
 *      a form can highlight the offending input without guessing.
 *
 * Usage:
 *   @Body(new ZodValidationPipe(LoginBody)) body: LoginBodyDto
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;

    throw Errors.validation(result.error.issues.map(toFieldError));
  }
}

/**
 * Converts one Zod issue into the pair the client needs.
 *
 * `issue.code` is a stable Zod identifier (`too_small`, `invalid_type`,
 * `unrecognized_keys`, ...) and is the closest thing to a machine-readable
 * rule. It says *what* was wrong without saying *what was sent*.
 */
export function toFieldError(issue: z.core.$ZodIssue): ValidationFieldError {
  // A root-level issue (the whole body was the wrong shape) has an empty path.
  const field = issue.path.length > 0 ? issue.path.join('.') : '(body)';
  return { field, rule: ruleFor(issue) };
}

/** Turns a Zod issue into a rule name, folding in the bounds where they help. */
function ruleFor(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'too_small':
      return issue.origin === 'string' ? `min_length_${issue.minimum}` : `min_${issue.minimum}`;
    case 'too_big':
      return issue.origin === 'string' ? `max_length_${issue.maximum}` : `max_${issue.maximum}`;
    case 'invalid_type':
      return 'required';
    case 'invalid_format':
      return `format_${issue.format}`;
    case 'unrecognized_keys':
      // Name the keys only when they look like a field name. A key is submitted
      // content too: echoing an arbitrary string back lets a caller put
      // whatever they like into our response body, and a client that renders
      // the rule would display it. Anything not shaped like a DTO field is
      // reported by count instead.
      return unknownKeysRule(issue.keys);
    case 'invalid_value':
      return 'not_allowed';
    case 'not_multiple_of':
      return `multiple_of_${issue.divisor}`;
    case 'invalid_union':
      return 'invalid';
    case 'custom': {
      // A refinement attaches its rule name in `params.rule` — this is how the
      // password policy reports `password_too_common` rather than the generic
      // 'custom', which a client could not translate into a sentence. Only a
      // rule-shaped string is accepted, for the same reason as above: the value
      // must never be able to carry submitted content out to the client.
      const rule = issue.params?.rule;
      return typeof rule === 'string' && RULE_NAME.test(rule) ? rule : 'invalid';
    }
    default:
      return issue.code;
  }
}

/** A rule identifier: lowercase snake_case, short. */
const RULE_NAME = /^[a-z][a-z0-9_]{0,40}$/;

/** A DTO field name: lowercase, short, no punctuation. */
const FIELD_NAME = /^[a-z][a-z0-9_]{0,40}$/i;

/** `unknown_field:role` when the keys are safe to name, else `unknown_field_2`. */
function unknownKeysRule(keys: readonly string[]): string {
  const safe = keys.filter((key) => FIELD_NAME.test(key));
  if (safe.length === keys.length && safe.length > 0) {
    return `unknown_field:${safe.join(',')}`;
  }
  return `unknown_field_${keys.length}`;
}
