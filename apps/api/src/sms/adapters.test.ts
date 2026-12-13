import { describe, expect, it } from 'vitest';
import { AakashSmsProvider, SparrowSmsProvider } from './adapters.js';

/**
 * The stubs exist so `SMS_PROVIDER=sparrow` is a loud failure, not a silent one.
 *
 * What these tests protect: that the failure says what a human must supply, and
 * that no vendor endpoint was invented. A guessed endpoint would send OTP codes
 * and phone numbers to a host nobody in this project controls, which is worse
 * than not sending at all.
 */
describe('unimplemented SMS adapters', () => {
  const message = {
    to: '+9779812345678',
    body: 'Your E-Tarkari code is 123456.',
    purpose: 'login' as const,
    language: 'en' as const,
  };

  for (const Provider of [SparrowSmsProvider, AakashSmsProvider]) {
    describe(Provider.name, () => {
      it('fails with NOT_IMPLEMENTED rather than pretending to send', async () => {
        const provider = new Provider();
        await expect(provider.send(message)).rejects.toMatchObject({
          code: 'NOT_IMPLEMENTED',
        });
      });

      it('names what a human must supply', async () => {
        const provider = new Provider();
        const error = await provider.send(message).catch((e: unknown) => e as Error);
        expect(error.message).toContain('API_TOKEN');
        expect(error.message).toContain('SMS_SENDER_ID');
        expect(error.message).toContain('endpoint');
      });

      it('never puts the phone number or the code in the error', async () => {
        // The error is logged. A message that repeated the body would put an OTP
        // in the log through a second path.
        const provider = new Provider();
        const error = await provider.send(message).catch((e: unknown) => e as Error);
        expect(error.message).not.toContain('+9779812345678');
        expect(error.message).not.toContain('123456');
      });

      it('has a name that is not the vendor brand', () => {
        expect(new Provider().name).toMatch(/^[a-z]+$/);
      });
    });
  }

  it('tells the operator not to invent an endpoint', async () => {
    const error = await new SparrowSmsProvider().send(message).catch((e: unknown) => e as Error);
    expect(error.message).toMatch(/do not invent an endpoint/i);
  });
});
