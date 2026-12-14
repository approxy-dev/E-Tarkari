import { describe, expect, it } from 'vitest';
import { NotificationsQuerySchema } from './notifications.schema.js';

/**
 * The inbox query (T7.07): `unread` is an explicit true/false
 * enum — never boolean coercion, where the string `'false'`
 * would read as true.
 */
describe('NotificationsQuerySchema', () => {
  it('parses unread=true/false explicitly', () => {
    expect(NotificationsQuerySchema.parse({ unread: 'true' }).unread).toBe(true);
    expect(NotificationsQuerySchema.parse({ unread: 'false' }).unread).toBe(false);
    expect(NotificationsQuerySchema.parse({}).unread).toBeUndefined();
  });

  it('refuses other unread spellings and unknown keys', () => {
    expect(NotificationsQuerySchema.safeParse({ unread: 'yes' }).success).toBe(false);
    expect(NotificationsQuerySchema.safeParse({ unread: '1' }).success).toBe(false);
    expect(NotificationsQuerySchema.safeParse({ channel: 'push' }).success).toBe(false);
  });

  it('coerces an integer limit and refuses a fractional one', () => {
    expect(NotificationsQuerySchema.parse({ limit: '50' }).limit).toBe(50);
    expect(NotificationsQuerySchema.safeParse({ limit: '2.5' }).success).toBe(false);
  });
});
