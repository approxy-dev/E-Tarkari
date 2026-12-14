import { describe, expect, it } from 'vitest';
import { ExpoPushProvider, FcmPushProvider } from './adapters.js';

/**
 * The stubs exist so `PUSH_PROVIDER=expo|fcm` is a loud failure,
 * not a silent one (T7.07): the error names what a human must
 * supply, invents no endpoint, and never repeats the token or
 * body it was handed.
 */
describe('unimplemented push adapters', () => {
  const message = {
    token: 'ExponentPushToken[secret-device-token]',
    platform: 'android' as const,
    title: 'Order delivered',
    body: 'Order #42 was delivered.',
    data: { orderId: '00000000-0000-4000-8000-000000000001' },
  };

  for (const Provider of [ExpoPushProvider, FcmPushProvider]) {
    describe(Provider.name, () => {
      it('fails with NOT_IMPLEMENTED rather than pretending to send', async () => {
        await expect(new Provider().send(message)).rejects.toMatchObject({
          code: 'NOT_IMPLEMENTED',
        });
      });

      it('names what a human must supply', async () => {
        const error = await new Provider().send(message).catch((e: unknown) => e as Error);
        expect(error.message).toContain('A human must supply');
        expect(error.message).toMatch(/endpoint/i);
        expect(error.message).toMatch(/invalid_token|dead/);
      });

      it('never puts the token or body in the error', async () => {
        const error = await new Provider().send(message).catch((e: unknown) => e as Error);
        expect(error.message).not.toContain('secret-device-token');
        expect(error.message).not.toContain('Order #42');
      });
    });
  }

  it('tells the operator not to invent an endpoint', async () => {
    const error = await new ExpoPushProvider().send(message).catch((e: unknown) => e as Error);
    expect(error.message).toMatch(/do not invent an endpoint/i);
  });
});
