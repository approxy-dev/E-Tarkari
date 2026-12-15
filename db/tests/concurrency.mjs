/**
 * Concurrency / race tests, as a native Node port of `concurrency_tests.sh`.
 *
 * The shell original is kept beside this file as the reference spec. It cannot
 * run on this Windows machine: Git Bash (MSYS2) is unable to fork child
 * processes while Bitdefender's Advanced Threat Defense is active, so every
 * `psql "$PSQL ... &"` dies with 0xC0000142. Node spawning psql.exe directly is
 * unaffected, so the same races are expressed here instead.
 *
 * Each case keeps two transactions open with `pg_sleep(2)` so they genuinely
 * overlap, then asserts that the database - not the application - decided the
 * winner. That is Golden Rule R7 in executable form: stock, one-rider-per-order
 * and coupon limits are enforced by constraints and triggers, so a race cannot
 * produce two winners.
 *
 * Run from `pnpm concurrency`, which supplies the connection details.
 */

import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const STORE = '00000000-0000-4000-8000-000000001001';
const C1 = '00000000-0000-4000-8000-000000000011';
const C2 = '00000000-0000-4000-8000-000000000012';
const PT = 'ST_SetSRID(ST_MakePoint(85.3220,27.7170),4326)::geography';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {{ psqlBin: string, host: string, port: string, user: string,
 *           password: string, database: string }} options
 * @returns {Promise<{ lines: string[], passed: number, failed: number }>}
 */
export async function runConcurrency(options) {
  const { psqlBin, host, port, user, password, database } = options;
  const env = { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: 'UTF8' };
  const base = ['-X', '-q', '-t', '-A', '-h', host, '-p', port, '-U', user, '-d', database];

  /** Runs psql and never rejects: races are expected to fail at the database. */
  const run = (args) =>
    new Promise((resolve) => {
      execFile(
        psqlBin,
        [...base, ...args],
        { env, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
        (error, stdout, stderr) => {
          resolve({
            code: typeof error?.code === 'number' ? error.code : error ? -1 : 0,
            stdout: String(stdout ?? '').trim(),
            stderr: String(stderr ?? '').trim(),
          });
        },
      );
    });

  const q = async (sql) => {
    const result = await run(['-c', sql]);
    return result.stdout;
  };

  const lines = [];
  let passed = 0;
  let failed = 0;
  const say = (label, got, want) => {
    if (got === want) {
      lines.push(`PASS ${label}`);
      passed += 1;
    } else {
      lines.push(`FAIL ${label} (got '${got}', expected '${want}')`);
      failed += 1;
    }
  };

  const dir = await mkdtemp(path.join(tmpdir(), 'etarkari-concurrency-'));

  try {
    // ---- C1: two buyers, 5 kg in stock, 3 kg each -------------------------
    await q(
      'INSERT INTO inventory_movements(product_id,reason,qty_change) ' +
        "VALUES ('00000000-0000-4000-8000-000000002006','spoilage',-95)",
    );
    const orderFile = path.join(dir, 'order.sql');
    await writeFile(
      orderFile,
      `BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES (:'oid','${STORE}',:'cust','R','+9779810000011','x',${PT});
INSERT INTO order_items(order_id,variant_id,quantity) VALUES (:'oid','00000000-0000-4000-8000-000000003007',3);
SELECT pg_sleep(2);
COMMIT;
`,
      'utf8',
    );

    const c1a = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000a001',
      '-v',
      `cust=${C1}`,
      '-f',
      orderFile,
    ]);
    await sleep(700);
    const c1b = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000a002',
      '-v',
      `cust=${C2}`,
      '-f',
      orderFile,
    ]);
    await Promise.all([c1a, c1b]);

    say(
      'C1 oversell race: 2 buyers x 3 kg, 5 kg in stock -> exactly one order',
      await q(
        'SELECT count(*) FROM orders WHERE id IN ' +
          "('00000000-0000-4000-8000-00000000a001','00000000-0000-4000-8000-00000000a002')",
      ),
      '1',
    );
    say(
      'C1 reserved stock = 3 kg (never above on-hand)',
      await q(
        "SELECT reserved_qty FROM inventory WHERE product_id='00000000-0000-4000-8000-000000002006'",
      ),
      '3.000',
    );

    // ---- C2: two riders accept the same order at once ---------------------
    await q(`BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES ('00000000-0000-4000-8000-00000000b001','${STORE}','${C1}','R','+9779810000011','x',${PT});
INSERT INTO order_items(order_id,variant_id,quantity) VALUES ('00000000-0000-4000-8000-00000000b001','00000000-0000-4000-8000-000000003003',1);
COMMIT;
UPDATE orders SET status='accepted' WHERE id='00000000-0000-4000-8000-00000000b001';
UPDATE orders SET status='preparing' WHERE id='00000000-0000-4000-8000-00000000b001';
UPDATE order_items SET quantity_fulfilled=quantity WHERE order_id='00000000-0000-4000-8000-00000000b001';
UPDATE orders SET status='ready_for_pickup' WHERE id='00000000-0000-4000-8000-00000000b001';`);

    const acceptFile = path.join(dir, 'accept.sql');
    await writeFile(
      acceptFile,
      `BEGIN;
INSERT INTO rider_assignments(order_id,rider_id,status) VALUES ('00000000-0000-4000-8000-00000000b001',:'rid','accepted');
SELECT pg_sleep(2);
COMMIT;
`,
      'utf8',
    );

    const c2a = run(['-v', 'rid=00000000-0000-4000-8000-000000000121', '-f', acceptFile]);
    await sleep(700);
    const c2b = run(['-v', 'rid=00000000-0000-4000-8000-000000000122', '-f', acceptFile]);
    await Promise.all([c2a, c2b]);

    say(
      'C2 two riders accept at once -> exactly one accepted assignment',
      await q(
        'SELECT count(*) FROM rider_assignments ' +
          "WHERE order_id='00000000-0000-4000-8000-00000000b001' AND status='accepted'",
      ),
      '1',
    );
    say(
      'C2 order is assigned to the winner',
      await q("SELECT status FROM orders WHERE id='00000000-0000-4000-8000-00000000b001'"),
      'rider_assigned',
    );

    // ---- C3: coupon with usage_limit_total = 1 ---------------------------
    await q(
      'INSERT INTO offers(id,scope,created_by,code,title_en,title_ne,discount_type,' +
        'discount_value,starts_at,ends_at,usage_limit_total) VALUES ' +
        "('00000000-0000-4000-8000-00000000c001','platform','00000000-0000-4000-8000-000000000001'," +
        "'ONLY1','x','x','fixed_amount',10,now()-interval '1 h',now()+interval '1 d',1)",
    );

    const couponFile = path.join(dir, 'coupon.sql');
    await writeFile(
      couponFile,
      `BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location,offer_id,discount_total)
 VALUES (:'oid','${STORE}',:'cust','R','+9779810000011','x',${PT},'00000000-0000-4000-8000-00000000c001',10);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES (:'oid','00000000-0000-4000-8000-000000003003',1);
INSERT INTO offer_redemptions(offer_id,customer_id,order_id,discount_amount)
 VALUES ('00000000-0000-4000-8000-00000000c001',:'cust',:'oid',10);
SELECT pg_sleep(2);
COMMIT;
`,
      'utf8',
    );

    const c3a = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000c101',
      '-v',
      `cust=${C1}`,
      '-f',
      couponFile,
    ]);
    await sleep(700);
    const c3b = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000c102',
      '-v',
      `cust=${C2}`,
      '-f',
      couponFile,
    ]);
    await Promise.all([c3a, c3b]);

    say(
      'C3 coupon with total limit 1 redeemed twice at once -> one redemption',
      await q(
        'SELECT count(*) FROM offer_redemptions ' +
          "WHERE offer_id='00000000-0000-4000-8000-00000000c001'",
      ),
      '1',
    );
    say(
      'C3 used_count = 1',
      await q("SELECT used_count FROM offers WHERE id='00000000-0000-4000-8000-00000000c001'"),
      '1',
    );

    // ---- C4: a discount without an offer is rejected at COMMIT -----------
    await run([
      '-c',
      `BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location,discount_total)
 VALUES ('00000000-0000-4000-8000-00000000d001','${STORE}','${C1}','R','+9779810000011','x',${PT},10);
INSERT INTO order_items(order_id,variant_id,quantity) VALUES ('00000000-0000-4000-8000-00000000d001','00000000-0000-4000-8000-000000003003',1);
COMMIT;`,
    ]);
    say(
      'C4 discount without an offer is rejected at COMMIT',
      await q("SELECT count(*) FROM orders WHERE id='00000000-0000-4000-8000-00000000d001'"),
      '0',
    );

    // ---- C5: an order with no items cannot be committed ------------------
    await run([
      '-c',
      `BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES ('00000000-0000-4000-8000-00000000d002','${STORE}','${C1}','R','+9779810000011','x',${PT});
COMMIT;`,
    ]);
    say(
      'C5 an order without items cannot be committed',
      await q("SELECT count(*) FROM orders WHERE id='00000000-0000-4000-8000-00000000d002'"),
      '0',
    );

    // ---- C6: parallel spoilage against one product (T3.08) -----------------
    // A fresh product with exactly 10 kg: two sessions write off 6 kg
    // each at once. The movement trigger's UPDATE locks the inventory
    // row, so the second insert waits, then fails the on-hand CHECK
    // (10 - 6 - 6 < 0) instead of both succeeding — the database, not
    // an application pre-check, decides OUT_OF_STOCK.
    await q(
      'INSERT INTO products(id,store_id,name_en,name_ne,base_unit) VALUES ' +
        `('00000000-0000-4000-8000-00000000f001','${STORE}','Spoilage Race','x','kg')`,
    );
    await q(
      'INSERT INTO inventory_movements(product_id,reason,qty_change) ' +
        "VALUES ('00000000-0000-4000-8000-00000000f001','restock',10)",
    );
    const spoilageFile = path.join(dir, 'spoilage.sql');
    await writeFile(
      spoilageFile,
      `BEGIN;
INSERT INTO inventory_movements(product_id,reason,qty_change)
 VALUES ('00000000-0000-4000-8000-00000000f001','spoilage',-6);
SELECT pg_sleep(2);
COMMIT;
`,
      'utf8',
    );
    const c6a = run(['-f', spoilageFile]);
    await sleep(700);
    const c6b = run(['-f', spoilageFile]);
    await Promise.all([c6a, c6b]);

    say(
      'C6 parallel spoilage 2 x 6 kg, 10 kg in stock -> exactly one movement',
      await q(
        'SELECT count(*) FROM inventory_movements ' +
          "WHERE product_id='00000000-0000-4000-8000-00000000f001' AND reason='spoilage'",
      ),
      '1',
    );
    say(
      'C6 on-hand = 4 kg after the race (never negative)',
      await q(
        "SELECT quantity_on_hand FROM inventory WHERE product_id='00000000-0000-4000-8000-00000000f001'",
      ),
      '4.000',
    );

    // ---- C7: the ledger still reconciles after every race ----------------
    say(
      'C7 stock still matches the ledger after the races',
      await q('SELECT count(*) FROM v_inventory_drift'),
      '0',
    );

    // ---- C8: two reviews of one store at once (T5.08) ---------------------
    // The rating trigger locks the store row before aggregating, so
    // the second review waits, then aggregates over both rows. Without
    // lock-first, each snapshot misses the other's uncommitted review
    // and the last writer leaves rating_count one short.
    for (const [oid, cust] of [
      ['00000000-0000-4000-8000-00000000e101', C1],
      ['00000000-0000-4000-8000-00000000e102', C2],
    ]) {
      await q(`BEGIN;
INSERT INTO orders(id,store_id,customer_id,recipient_name,recipient_phone,delivery_address_text,delivery_location)
 VALUES ('${oid}','${STORE}','${cust}','R','+9779810000011','x',${PT});
INSERT INTO order_items(order_id,variant_id,quantity) VALUES ('${oid}','00000000-0000-4000-8000-000000003003',1);
COMMIT;
UPDATE orders SET status='accepted' WHERE id='${oid}';
UPDATE orders SET status='preparing' WHERE id='${oid}';
UPDATE order_items SET quantity_fulfilled=quantity WHERE order_id='${oid}';
UPDATE orders SET status='ready_for_pickup' WHERE id='${oid}';
UPDATE orders SET rider_id='00000000-0000-4000-8000-000000000121', status='rider_assigned' WHERE id='${oid}';
UPDATE orders SET status='picked_up' WHERE id='${oid}';
UPDATE orders SET delivery_verified_at=now() WHERE id='${oid}';
UPDATE orders SET status='delivered' WHERE id='${oid}';`);
    }
    const ratingCountBefore = Number(
      await q(`SELECT rating_count FROM stores WHERE id='${STORE}'`),
    );
    const reviewFile = path.join(dir, 'review.sql');
    await writeFile(
      reviewFile,
      `BEGIN;
INSERT INTO reviews(order_id,customer_id,store_rating,rider_rating)
 VALUES (:'oid',:'cust',:'stars',:'stars');
SELECT pg_sleep(2);
COMMIT;
`,
      'utf8',
    );
    const c8a = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000e101',
      '-v',
      `cust=${C1}`,
      '-v',
      'stars=5',
      '-f',
      reviewFile,
    ]);
    await sleep(700);
    const c8b = run([
      '-v',
      'oid=00000000-0000-4000-8000-00000000e102',
      '-v',
      `cust=${C2}`,
      '-v',
      'stars=3',
      '-f',
      reviewFile,
    ]);
    await Promise.all([c8a, c8b]);

    say(
      'C8 concurrent reviews both land in the store rating count',
      await q(`SELECT rating_count FROM stores WHERE id='${STORE}'`),
      String(ratingCountBefore + 2),
    );
    say(
      'C8 store rating_avg equals the aggregate over all its reviews',
      await q(
        `SELECT (s.rating_avg = COALESCE((SELECT round(avg(r.store_rating),2) FROM reviews r ` +
          `JOIN orders o ON o.id=r.order_id WHERE o.store_id=s.id),0))::text ` +
          `FROM stores s WHERE s.id='${STORE}'`,
      ),
      'true',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  return { lines, passed, failed };
}
