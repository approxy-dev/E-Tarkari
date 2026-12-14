import { describe, expect, it, vi } from 'vitest';
import { dictionaries } from '@etarkari/shared/i18n';
import type { TxClient } from '../../db/db.service.js';
import { NOTIFICATION_TEMPLATES } from './notification-catalog.js';
import { NotificationService } from './notification.service.js';

/**
 * Notification core (T7.06) against a fake transaction client:
 * rendering in the recipient's language, the param allowlist,
 * channel policy, dedupe composition and the catalog/dictionary
 * parity the bilingual contract rests on. The e2e suite proves
 * the same rows against real PostgreSQL, including rollback.
 */

const EN_USER = '11111111-1111-4111-8111-111111111111';
const NE_USER = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '99999999-9999-4999-8999-999999999999';

interface CapturedInsert {
  sql: string;
  values: unknown[];
}

/** Fake tx: answers the recipient-language read, captures inserts. */
function fakeTx(languages: Record<string, string> = { [EN_USER]: 'en', [NE_USER]: 'ne' }) {
  const inserts: CapturedInsert[] = [];
  const queries: string[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
      queries.push(sql);
      if (sql.includes('FROM users')) {
        const ids = params[0] as string[];
        return {
          rows: ids
            .filter((id) => id in languages)
            .map((id) => ({ id, preferred_language: languages[id] })),
          rowCount: ids.length,
        };
      }
      if (sql.includes('INSERT INTO notifications')) {
        inserts.push({ sql, values: [...params] });
        // One tuple per 10 bound values.
        return { rows: [], rowCount: params.length / 10 };
      }
      throw new Error(`unexpected query: ${sql}`);
    }),
  };
  return { client: client as unknown as TxClient, inserts, queries };
}

/** The inserted rows as objects, from the captured bind values. */
function insertedRows(inserts: CapturedInsert[]) {
  return inserts.flatMap((insert) => {
    const rows = [];
    for (let i = 0; i < insert.values.length; i += 10) {
      const v = insert.values.slice(i, i + 10);
      rows.push({
        userId: v[0],
        type: v[1],
        title: v[2],
        body: v[3],
        templateKey: v[4],
        params: JSON.parse(v[5] as string) as Record<string, string>,
        channel: v[6],
        data: JSON.parse(v[7] as string) as Record<string, string>,
        dedupeKey: v[8],
        status: v[9],
      });
    }
    return rows;
  });
}

describe('notification catalog', () => {
  it('matches the en and ne dictionaries key for key, placeholder for placeholder', () => {
    const catalogKeys = Object.keys(NOTIFICATION_TEMPLATES).sort();
    for (const language of ['en', 'ne'] as const) {
      const dict = dictionaries[language].notifications as Record<
        string,
        { title: string; body: string }
      >;
      expect(Object.keys(dict).sort(), language).toEqual(catalogKeys);
      for (const [key, template] of Object.entries(NOTIFICATION_TEMPLATES)) {
        const placeholders = [
          ...new Set(`${dict[key]!.title} ${dict[key]!.body}`.match(/\{(\w+)\}/g) ?? []),
        ]
          .map((match) => match.slice(1, -1))
          .sort();
        expect(placeholders, `${language}:${key}`).toEqual([...template.params].sort());
      }
    }
  });

  it('queues SMS for the assignment offer only', () => {
    const sms = Object.entries(NOTIFICATION_TEMPLATES)
      .filter(([, template]) => (template.channels as readonly string[]).includes('sms'))
      .map(([key]) => key);
    expect(sms).toEqual(['offerAvailable']);
  });
});

describe('NotificationService.enqueue', () => {
  const service = new NotificationService();

  it('renders title/body in each recipient language and keeps template+params', async () => {
    const { client, inserts } = fakeTx();
    const count = await service.enqueueMany(client, [
      {
        userId: EN_USER,
        templateKey: 'orderPlaced',
        params: { orderNumber: '100001', storeNameEn: 'Fresh Mart', storeNameNe: 'ताजा पसल' },
        dedupeKey: `order.placed:${ORDER_ID}`,
        data: { entityType: 'order', entityId: ORDER_ID, orderId: ORDER_ID },
      },
      {
        userId: NE_USER,
        templateKey: 'orderPlaced',
        params: { orderNumber: '100001', storeNameEn: 'Fresh Mart', storeNameNe: 'ताजा पसल' },
        dedupeKey: `order.placed:${ORDER_ID}`,
        data: { entityType: 'order', entityId: ORDER_ID, orderId: ORDER_ID },
      },
    ]);

    // in_app + push per recipient.
    expect(count).toBe(4);
    const rows = insertedRows(inserts);
    const en = rows.find((row) => row.userId === EN_USER && row.channel === 'in_app')!;
    expect(en.title).toBe('Order received');
    expect(en.body).toBe('Order 100001 was received by Fresh Mart.');
    expect(en.params).toEqual({ orderNumber: '100001', storeName: 'Fresh Mart' });
    expect(en.status).toBe('sent');
    expect(en.dedupeKey).toBe(`order.placed:${ORDER_ID}:${EN_USER}:in_app`);

    const ne = rows.find((row) => row.userId === NE_USER && row.channel === 'in_app')!;
    expect(ne.title).toBe('अर्डर प्राप्त भयो');
    // T11.08: numeric params render with Devanagari digits in Nepali;
    // the stored params stay ASCII.
    expect(ne.body).toBe('ताजा पसल ले अर्डर १००००१ प्राप्त गर्‍यो।');
    expect(ne.params).toEqual({ orderNumber: '100001', storeName: 'ताजा पसल' });

    const push = rows.find((row) => row.userId === EN_USER && row.channel === 'push')!;
    expect(push.status).toBe('pending');
    expect(push.dedupeKey).toBe(`order.placed:${ORDER_ID}:${EN_USER}:push`);
    expect(inserts[0]!.sql).toContain(
      'ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING',
    );
  });

  it('forces in_app even when the caller asks only for push', async () => {
    const { client, inserts } = fakeTx();
    await service.enqueue(client, {
      userId: EN_USER,
      templateKey: 'kycApproved',
      channels: ['push'],
      dedupeKey: 'rider.kyc_approved:rider-1:2026-12-14',
    });
    expect(insertedRows(inserts).map((row) => row.channel)).toEqual(['in_app', 'push']);
  });

  it('queues in_app + push + sms for an assignment offer', async () => {
    const { client, inserts } = fakeTx();
    await service.enqueue(client, {
      userId: NE_USER,
      templateKey: 'offerAvailable',
      params: { distance: '1.2 km' },
      dedupeKey: 'assignment.offered:assignment-1',
    });
    const rows = insertedRows(inserts);
    expect(rows.map((row) => row.channel)).toEqual(['in_app', 'push', 'sms']);
    // T11.08: distance digits + unit localise in Nepali bodies.
    expect(rows[0]!.body).toBe('१.२ किमि टाढा एउटा डेलिभरी उपलब्ध छ।');
    expect(rows.map((row) => row.status)).toEqual(['sent', 'pending', 'pending']);
  });

  it('skips a missing/deleted recipient instead of failing the event', async () => {
    const { client, inserts } = fakeTx({});
    const count = await service.enqueue(client, {
      userId: EN_USER,
      templateKey: 'kycApproved',
      dedupeKey: 'rider.kyc_approved:rider-1:2026-12-14',
    });
    expect(count).toBe(0);
    expect(inserts).toHaveLength(0);
  });

  it('refuses undeclared params — a phone, code or reason never reaches a body', async () => {
    const { client } = fakeTx();
    for (const params of [
      { orderNumber: '1', storeName: 'Mart', phone: '+9779812345678' },
      { orderNumber: '1', storeName: 'Mart', deliveryCode: '1234' },
      { orderNumber: '1', storeName: 'Mart', reason: 'customer said so' },
    ]) {
      await expect(
        service.enqueue(client, {
          userId: EN_USER,
          templateKey: 'orderPlaced',
          params,
          dedupeKey: `order.placed:${ORDER_ID}`,
        }),
      ).rejects.toThrow(/does not take param/);
    }
  });

  it('refuses a missing param, an empty param and a malformed dedupe key', async () => {
    const { client } = fakeTx();
    await expect(
      service.enqueue(client, {
        userId: EN_USER,
        templateKey: 'orderPlaced',
        params: { orderNumber: '1' },
        dedupeKey: `order.placed:${ORDER_ID}`,
      }),
    ).rejects.toThrow(/missing param storeName/);
    await expect(
      service.enqueue(client, {
        userId: EN_USER,
        templateKey: 'orderPlaced',
        params: { orderNumber: '1', storeName: '   ' },
        dedupeKey: `order.placed:${ORDER_ID}`,
      }),
    ).rejects.toThrow(/is empty/);
    await expect(
      service.enqueue(client, {
        userId: EN_USER,
        templateKey: 'kycApproved',
        dedupeKey: 'not a key!',
      }),
    ).rejects.toThrow(/dedupe key/);
  });

  it('escapes param values: braces render literally, controls are stripped, rider is first name only', async () => {
    const { client, inserts } = fakeTx();
    await service.enqueue(client, {
      userId: EN_USER,
      templateKey: 'riderAssigned',
      params: { orderNumber: '{riderName}\n100001', riderName: 'Sita Sharma' },
      dedupeKey: `order.rider_assigned:${ORDER_ID}:assignment-1`,
    });
    const row = insertedRows(inserts)[0]!;
    expect(row.body).toBe('Sita is picking up order {riderName} 100001.');
    expect(row.params.riderName).toBe('Sita');
  });

  it('validates the whole batch before writing any of it', async () => {
    const { client, inserts, queries } = fakeTx();
    await expect(
      service.enqueueMany(client, [
        {
          userId: EN_USER,
          templateKey: 'kycApproved',
          dedupeKey: 'rider.kyc_approved:rider-1:2026-12-14',
        },
        {
          userId: NE_USER,
          templateKey: 'orderPlaced',
          params: { orderNumber: '1' },
          dedupeKey: `order.placed:${ORDER_ID}`,
        },
      ]),
    ).rejects.toThrow(/missing param/);
    expect(inserts).toHaveLength(0);
    expect(queries).toHaveLength(0);
  });
});
