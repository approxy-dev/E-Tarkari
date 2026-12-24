import { normalizeNepaliPhone } from '@etarkari/shared/constants';

/**
 * The single Email-or-phone identifier (Boss's auth redesign), and how
 * it resolves to a verification channel.
 *
 * Clients send one `identifier`: containing `@` means email (email
 * OTP via Gmail SMTP — the selected flow for signup and login),
 * anything else is a phone number (WhatsApp OTP via the Meta
 * WhatsApp Business Cloud API, dormant behind config: no phone-code
 * UI is selected now, but the server path stays ready). The older explicit
 * shape — `phone` / `email` plus an optional `channel` — keeps
 * working unchanged: phone-only with no channel still means SMS
 * (the Sparrow path stays intact, it is just no longer what the UI
 * selects), and `channel: 'whatsapp'` with a `phone` is the explicit
 * spelling of the phone identifier.
 *
 * This module is pure (no config, no database) so the Zod schemas,
 * `OtpService` and `MobileAuthService` all resolve the same way and
 * cannot drift. It returns normalized values or a list of validation
 * fields; callers decide how to throw.
 */

/** Delivery channel for a code: SMS/WhatsApp to a phone, email to an address. */
export type OtpChannel = 'sms' | 'email' | 'whatsapp';

/** The identifier fields an OTP request/verify body may carry. */
export interface OtpIdentifierInput {
  identifier?: string;
  phone?: string;
  email?: string;
  channel?: OtpChannel;
}

/** A resolved, normalized identifier. Exactly one of phone/email is set. */
export interface ResolvedOtpIdentifier {
  channel: OtpChannel;
  /** Normalized E.164 phone; set for sms/whatsapp. */
  phone?: string;
  /** Normalized lowercase email; set for email. */
  email?: string;
  /**
   * The other identifier, when the caller also supplied one (signup
   * carries email + phone; only the email is proved, the phone is
   * stored unverified). Normalized.
   */
  otherPhone?: string;
  otherEmail?: string;
}

export type OtpIdentifierResolution =
  | { ok: true; value: ResolvedOtpIdentifier }
  | { ok: false; fields: Array<{ field: string; rule: string }> };

/** Normalizes an email identifier, or null when malformed. */
export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/**
 * Resolves identifier/phone/email/channel to one channel and one
 * normalized verified identifier.
 *
 * Rules:
 *   - `identifier` with `@` => email channel; without => whatsapp.
 *     An explicit `channel` that disagrees is a validation error
 *     (the identifier already chose the channel; silently honouring
 *     the other would send a code somewhere the client did not ask).
 *   - A same-kind `phone`/`email` beside `identifier` must name the
 *     same value, or the request is ambiguous about what is being
 *     verified. The other kind is the optional secondary identifier.
 *   - Without `identifier`: explicit channel wins; else email when
 *     an email is present, else SMS (backward compatible).
 *   - The verified identifier must be present and well-formed.
 *     A supplied secondary must be well-formed too — it is stored.
 */
export function resolveOtpIdentifier(input: OtpIdentifierInput): OtpIdentifierResolution {
  const fields: Array<{ field: string; rule: string }> = [];
  const identifier = input.identifier?.trim() ? input.identifier.trim() : undefined;

  let channel: OtpChannel;
  let verifiedRaw: string | undefined;
  let verifiedField: 'identifier' | 'phone' | 'email';

  if (identifier !== undefined) {
    channel = identifier.includes('@') ? 'email' : 'whatsapp';
    verifiedRaw = identifier;
    verifiedField = 'identifier';
    if (input.channel !== undefined && input.channel !== channel) {
      fields.push({ field: 'channel', rule: 'not_allowed' });
    }
  } else {
    channel = input.channel ?? (input.email ? 'email' : 'sms');
    verifiedRaw = channel === 'email' ? input.email : input.phone;
    verifiedField = channel === 'email' ? 'email' : 'phone';
  }

  const isEmail = channel === 'email';
  let phone: string | undefined;
  let email: string | undefined;

  if (verifiedRaw === undefined || verifiedRaw.trim() === '') {
    fields.push({ field: verifiedField, rule: 'required' });
  } else if (isEmail) {
    const normalized = normalizeEmail(verifiedRaw);
    if (normalized === null) {
      fields.push({ field: verifiedField, rule: 'email_invalid' });
    } else {
      email = normalized;
    }
  } else {
    const normalized = normalizeNepaliPhone(verifiedRaw);
    if (normalized === null) {
      fields.push({ field: verifiedField, rule: 'phone_invalid' });
    } else {
      phone = normalized;
    }
  }

  // Same-kind explicit field beside `identifier` must agree; the
  // other-kind field is the secondary identifier.
  let otherPhone: string | undefined;
  let otherEmail: string | undefined;

  if (input.phone !== undefined) {
    const normalized = normalizeNepaliPhone(input.phone);
    if (normalized === null) {
      fields.push({ field: 'phone', rule: 'phone_invalid' });
    } else if (!isEmail) {
      if (phone !== undefined && normalized !== phone) {
        fields.push({ field: 'phone', rule: 'not_allowed' });
      }
    } else {
      otherPhone = normalized;
    }
  }
  if (input.email !== undefined) {
    const normalized = normalizeEmail(input.email);
    if (normalized === null) {
      fields.push({ field: 'email', rule: 'email_invalid' });
    } else if (isEmail) {
      if (email !== undefined && normalized !== email) {
        fields.push({ field: 'email', rule: 'not_allowed' });
      }
    } else {
      otherEmail = normalized;
    }
  }

  if (fields.length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: {
      channel,
      ...(phone !== undefined ? { phone } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(otherPhone !== undefined ? { otherPhone } : {}),
      ...(otherEmail !== undefined ? { otherEmail } : {}),
    },
  };
}
