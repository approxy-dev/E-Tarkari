import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/config/config.module.js';
import { DbService } from '../src/db/db.service.js';
import {
  MaintenanceJobs,
  type StaleReadyOrdersAlert,
} from '../src/modules/jobs/maintenance-jobs.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T6.10 dispatch/ops jobs acceptance, real PostgreSQL:
 *
 *   - a `ready_for_pickup` order past the alert threshold with
 *     no accepted assignment alerts through the hook (ids/age
 *     only) and is re-dispatched to a rider who came online
 *     after the original rounds; a fresh ready order and an
 *     assigned order do not alert; a rerun re-alerts (the
 *     documented repeat-while-stale rule) but makes no duplicate
 *     offer or audit row;
 *   - an `online` rider silent over ten minutes is forced
 *     offline with open offers cancelled and a null-actor
 *     `rider.offline` audit (`reason: 'location_stale'`); a
 *     `busy` rider, a freshly-pinged rider and an online rider
 *     holding an active delivery are untouched; a rerun is a
 *     no-op with no duplicate audit.
 *
 * Fixtures sit in Birgunj, away from every other suite's pin,
 * so dispatch candidates are only this file's riders. The jobs
 * scan the whole database, so assertions are scoped to this
 * file's ids — other suites' rows may also be judged, which is
 * the jobs working as designed. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

// Birgunj; 0.001° of latitude is roughly 111 m.
const STORE_PIN = { latitude: 27.0104, longitude: 84.8774 };
const north = (metres: number) => STORE_PIN.latitude + metres / 111_000;

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

describeDb('dispatch ops jobs (e2e)', () => {
  let helper: TestDb;
  let db: DbService;
  let jobs: MaintenanceJobs;
  let staleAlerts: StaleReadyOrdersAlert[];
  const createdUsers: string[] = [];
  const riderIds: string[] = [];
  const orderIds: string[] = [];
  const token = `opsjobs${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let storeId: string;
  let variantId: string;
  let customerId: string;

  async function makeRider(options: {
    status?: 'online' | 'offline' | 'busy';
    metresNorth?: number;
    locationAgeMinutes?: number;
  }): Promise<string> {
    const userId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(userId);
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status,
                           current_location, location_updated_at)
       VALUES ($1, 'Birgunj', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
               $4, $5, $6, $7, '2030-01-15', 'motorcycle', $8, 'approved', $9,
               ST_SetSRID(ST_MakePoint($2, $10), 4326)::geography,
               now() - make_interval(mins => $11))
       RETURNING id`,
      [
        userId,
        STORE_PIN.longitude,
        STORE_PIN.latitude,
        randomBytes(16),
        randomBytes(32),
        randomBytes(16),
        randomBytes(32),
        `OPS${digits(8)}`,
        options.status ?? 'online',
        north(options.metresNorth ?? 100),
        options.locationAgeMinutes ?? 0,
      ],
    );
    riderIds.push(rows[0].id);
    return rows[0].id;
  }

  /** An order walked to ready by SQL; no dispatch fires (that is the API's). */
  async function readyOrder(readyAgeMinutes = 0): Promise<string> {
    // Order + item in one transaction: the deferred constraint
    // trigger refuses an itemless order at commit.
    const orderId = await helper.tx(customerId, async (client) => {
      const orders = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location, payment_method)
         VALUES ($1, $2, 'Ops Customer', $3, 'Birgunj',
                 ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, 'cod')
         RETURNING id`,
        [storeId, customerId, uniquePhone(), STORE_PIN.longitude, north(500)],
      );
      await client.query(
        'INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)',
        [orders.rows[0].id, variantId],
      );
      // Weighed/confirmed, so the ready transition's guard passes.
      await client.query('UPDATE order_items SET quantity_fulfilled = 1 WHERE order_id = $1', [
        orders.rows[0].id,
      ]);
      return orders.rows[0].id;
    });
    orderIds.push(orderId);
    for (const status of ['accepted', 'preparing', 'ready_for_pickup']) {
      await helper.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, status]);
    }
    if (readyAgeMinutes > 0) {
      await helper.query(
        'UPDATE orders SET ready_at = now() - make_interval(mins => $2) WHERE id = $1',
        [orderId, readyAgeMinutes],
      );
    }
    return orderId;
  }

  async function riderStatus(riderId: string): Promise<string> {
    const rows = await helper.query<{ status: string }>('SELECT status FROM riders WHERE id = $1', [
      riderId,
    ]);
    return rows[0].status;
  }

  beforeAll(async () => {
    helper = openTestDb();
    db = new DbService({
      DATABASE_URL: testDatabaseUrl,
      DB_POOL_MAX: 3,
      DB_SSL: false,
      DB_STATEMENT_TIMEOUT_MS: 10_000,
      DB_IDLE_TX_TIMEOUT_MS: 15_000,
    } as unknown as AppConfig);
    staleAlerts = [];
    jobs = new MaintenanceJobs(
      db,
      { onInventoryDrift: () => undefined },
      undefined,
      undefined,
      undefined,
      undefined,
      { onStaleReadyOrders: (alert) => staleAlerts.push(alert) },
    );

    const ownerId = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    createdUsers.push(ownerId);
    customerId = await insertUser(helper, { role: 'customer', phone: uniquePhone() });
    createdUsers.push(customerId);
    const stores = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           max_delivery_distance_m)
       VALUES ($1, 'Ops Jobs Store', 'Ops Jobs Store', $2, $3, 'Birgunj',
               ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
               'approved', true, 0, 5000)
       RETURNING id`,
      [ownerId, `${token}-store`, uniquePhone(), STORE_PIN.longitude, STORE_PIN.latitude],
    );
    storeId = stores[0].id;
    // The order-insert trigger prices delivery from the tiers.
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 50)`,
      [storeId],
    );
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeId, `Ops Tomato ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 1000)`,
      [products[0].id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true)
       RETURNING id`,
      [products[0].id],
    );
    variantId = variants[0].id;
  });

  afterAll(async () => {
    // Leave nothing online or waiting behind for later suites.
    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = ANY($1::uuid[])`, [
      riderIds,
    ]);
    await helper.query(
      `UPDATE orders SET status = 'cancelled', cancellation_reason = 'ops_jobs_test_cleanup'
        WHERE id = ANY($1::uuid[])
          AND status IN ('ready_for_pickup', 'rider_assigned')`,
      [orderIds],
    );
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  it('alerts a stale ready order, re-dispatches it, and spares fresh/assigned orders', async () => {
    // An assigned order first: the accept trigger busies its rider.
    const assignedRider = await makeRider({ metresNorth: 100 });
    const assignedOrder = await readyOrder(30);
    await helper.query(
      `INSERT INTO rider_assignments (order_id, rider_id, status, expires_at, responded_at)
       VALUES ($1, $2, 'accepted', now() + interval '30 seconds', now())`,
      [assignedOrder, assignedRider],
    );
    expect(await riderStatus(assignedRider)).toBe('busy');

    const staleOrder = await readyOrder(20);
    const freshOrder = await readyOrder(0);
    // Came online after the stale order's original rounds: the
    // re-dispatch rescue case.
    const rescueRider = await makeRider({ metresNorth: 150 });

    staleAlerts = [];
    await jobs.alertStaleReadyOrders(Date.now());
    expect(staleAlerts).toHaveLength(1);
    const alerted = staleAlerts[0].orders;
    const stale = alerted.find((o) => o.orderId === staleOrder);
    expect(stale).toBeDefined();
    expect(stale?.ageSeconds).toBeGreaterThanOrEqual(20 * 60);
    expect(stale?.reoffered).toBe(1);
    expect(alerted.some((o) => o.orderId === freshOrder)).toBe(false);
    expect(alerted.some((o) => o.orderId === assignedOrder)).toBe(false);

    const offers = await helper.query<{ rider_id: string; status: string }>(
      'SELECT rider_id, status FROM rider_assignments WHERE order_id = $1',
      [staleOrder],
    );
    expect(offers).toEqual([{ rider_id: rescueRider, status: 'offered' }]);
    const offerAudits = await helper.query<{ actor_user_id: string | null; new_data: unknown }>(
      `SELECT actor_user_id, new_data FROM audit_logs
        WHERE entity_type = 'assignment' AND action = 'assignment.offer'
          AND new_data ->> 'orderId' = $1`,
      [staleOrder],
    );
    expect(offerAudits).toHaveLength(1);
    expect(offerAudits[0].actor_user_id).toBeNull();
    expect(offerAudits[0].new_data).toEqual(
      expect.objectContaining({ via: 'stale_ready_redispatch', riderId: rescueRider }),
    );

    // Rerun: the alert repeats while the order waits (the
    // documented rule), but no duplicate offer or audit row —
    // the only candidate has already been asked.
    staleAlerts = [];
    await jobs.alertStaleReadyOrders(Date.now());
    const again = staleAlerts[0]?.orders.find((o) => o.orderId === staleOrder);
    expect(again).toBeDefined();
    expect(again?.reoffered).toBe(0);
    const offersAfter = await helper.query('SELECT id FROM rider_assignments WHERE order_id = $1', [
      staleOrder,
    ]);
    expect(offersAfter).toHaveLength(1);
    const auditsAfter = await helper.query(
      `SELECT id FROM audit_logs
        WHERE entity_type = 'assignment' AND action = 'assignment.offer'
          AND new_data ->> 'orderId' = $1`,
      [staleOrder],
    );
    expect(auditsAfter).toHaveLength(1);

    await helper.query(`UPDATE riders SET status = 'offline' WHERE id = $1`, [rescueRider]);
  });

  it('forces a silent online rider offline, sparing busy/fresh/active-delivery riders', async () => {
    const staleRider = await makeRider({ metresNorth: 100, locationAgeMinutes: 25 });
    const offerOrder = await readyOrder(0);
    await helper.query(
      `INSERT INTO rider_assignments (order_id, rider_id, status, expires_at)
       VALUES ($1, $2, 'offered', now() + interval '30 seconds')`,
      [offerOrder, staleRider],
    );
    const busyRider = await makeRider({
      status: 'busy',
      metresNorth: 200,
      locationAgeMinutes: 60,
    });
    const freshRider = await makeRider({ metresNorth: 300, locationAgeMinutes: 2 });
    // Online on paper but holding a delivery: the belt case.
    const activeRider = await makeRider({ metresNorth: 400, locationAgeMinutes: 0 });
    const activeOrder = await readyOrder(0);
    await helper.query(
      `INSERT INTO rider_assignments (order_id, rider_id, status, expires_at, responded_at)
       VALUES ($1, $2, 'accepted', now() + interval '30 seconds', now())`,
      [activeOrder, activeRider],
    );
    await helper.query(
      `UPDATE riders
          SET status = 'online',
              location_updated_at = now() - interval '30 minutes'
        WHERE id = $1`,
      [activeRider],
    );

    await jobs.expireStaleRiderLocations(Date.now());

    expect(await riderStatus(staleRider)).toBe('offline');
    const offers = await helper.query<{ status: string }>(
      'SELECT status FROM rider_assignments WHERE order_id = $1 AND rider_id = $2',
      [offerOrder, staleRider],
    );
    expect(offers).toEqual([{ status: 'cancelled' }]);
    const audits = await helper.query<{ actor_user_id: string | null; new_data: unknown }>(
      `SELECT actor_user_id, new_data FROM audit_logs
        WHERE entity_type = 'rider' AND action = 'rider.offline' AND entity_id = $1`,
      [staleRider],
    );
    expect(audits).toHaveLength(1);
    expect(audits[0].actor_user_id).toBeNull();
    expect(audits[0].new_data).toEqual(
      expect.objectContaining({
        status: 'offline',
        cancelledOffers: 1,
        reason: 'location_stale',
        staleThresholdMinutes: 10,
      }),
    );

    expect(await riderStatus(busyRider)).toBe('busy');
    expect(await riderStatus(freshRider)).toBe('online');
    expect(await riderStatus(activeRider)).toBe('online');

    // Rerun is a no-op for this rider: still offline, no
    // duplicate audit row.
    await jobs.expireStaleRiderLocations(Date.now());
    expect(await riderStatus(staleRider)).toBe('offline');
    const auditsAfter = await helper.query(
      `SELECT id FROM audit_logs
        WHERE entity_type = 'rider' AND action = 'rider.offline' AND entity_id = $1`,
      [staleRider],
    );
    expect(auditsAfter).toHaveLength(1);
  });
});
