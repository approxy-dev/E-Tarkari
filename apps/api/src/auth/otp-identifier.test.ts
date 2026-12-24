import { describe, expect, it } from 'vitest';
import { resolveOtpIdentifier } from './otp-identifier.js';

/**
 * The single Email-or-phone identifier resolution shared by the
 * schemas and services: `@` => email, phone => WhatsApp, and the
 * explicit phone/email/channel shape unchanged for existing clients.
 */

describe('resolveOtpIdentifier', () => {
  it('resolves an email identifier to the email channel, normalized', () => {
    expect(resolveOtpIdentifier({ identifier: ' User@Example.com ' })).toEqual({
      ok: true,
      value: { channel: 'email', email: 'user@example.com' },
    });
  });

  it('resolves a phone identifier to WhatsApp, normalized to E.164', () => {
    expect(resolveOtpIdentifier({ identifier: '09812345678' })).toEqual({
      ok: true,
      value: { channel: 'whatsapp', phone: '+9779812345678' },
    });
  });

  it('keeps a supplied other identifier as the secondary', () => {
    expect(resolveOtpIdentifier({ identifier: 'user@example.com', phone: '9812345678' })).toEqual({
      ok: true,
      value: { channel: 'email', email: 'user@example.com', otherPhone: '+9779812345678' },
    });
    expect(resolveOtpIdentifier({ identifier: '9812345678', email: 'User@Example.com' })).toEqual({
      ok: true,
      value: { channel: 'whatsapp', phone: '+9779812345678', otherEmail: 'user@example.com' },
    });
  });

  it('rejects an explicit channel that disagrees with the identifier', () => {
    const result = resolveOtpIdentifier({ identifier: '9812345678', channel: 'sms' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fields).toContainEqual({ field: 'channel', rule: 'not_allowed' });
    }
    expect(resolveOtpIdentifier({ identifier: '9812345678', channel: 'whatsapp' }).ok).toBe(true);
    expect(resolveOtpIdentifier({ identifier: 'user@example.com', channel: 'email' }).ok).toBe(
      true,
    );
  });

  it('rejects a same-kind field naming a different value than the identifier', () => {
    const result = resolveOtpIdentifier({
      identifier: '9812345678',
      phone: '9851234567',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fields).toContainEqual({ field: 'phone', rule: 'not_allowed' });
    }
    // The same number in another spelling agrees.
    expect(resolveOtpIdentifier({ identifier: '9812345678', phone: '+9779812345678' }).ok).toBe(
      true,
    );
  });

  it('rejects malformed identifiers and malformed secondaries', () => {
    expect(resolveOtpIdentifier({ identifier: 'not-an-email@' }).ok).toBe(false);
    expect(resolveOtpIdentifier({ identifier: '123' }).ok).toBe(false);
    const result = resolveOtpIdentifier({ identifier: 'user@example.com', phone: '123' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fields).toContainEqual({ field: 'phone', rule: 'phone_invalid' });
    }
  });

  it('keeps the explicit shape: phone-only is SMS, email present is email', () => {
    expect(resolveOtpIdentifier({ phone: '9812345678' })).toEqual({
      ok: true,
      value: { channel: 'sms', phone: '+9779812345678' },
    });
    expect(resolveOtpIdentifier({ phone: '9812345678', channel: 'whatsapp' })).toEqual({
      ok: true,
      value: { channel: 'whatsapp', phone: '+9779812345678' },
    });
    expect(resolveOtpIdentifier({ phone: '9812345678', email: 'user@example.com' })).toEqual({
      ok: true,
      value: { channel: 'email', email: 'user@example.com', otherPhone: '+9779812345678' },
    });
    expect(
      resolveOtpIdentifier({
        phone: '9812345678',
        email: 'user@example.com',
        channel: 'sms',
      }),
    ).toEqual({
      ok: true,
      value: { channel: 'sms', phone: '+9779812345678', otherEmail: 'user@example.com' },
    });
  });

  it('requires the verified identifier for the chosen channel', () => {
    const noPhone = resolveOtpIdentifier({ channel: 'whatsapp' });
    expect(noPhone.ok).toBe(false);
    if (!noPhone.ok) {
      expect(noPhone.fields).toContainEqual({ field: 'phone', rule: 'required' });
    }
    const nothing = resolveOtpIdentifier({});
    expect(nothing.ok).toBe(false);
  });
});
