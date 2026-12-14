-- =====================================================================
-- 0011 — Review ratings (T5.08, G5)
--
-- `stores.rating_avg/rating_count` and the rider pair were never
-- maintained: discovery ordered by numbers nothing wrote. The
-- roadmap planned this as 0008; numbering shifted (0008 payments,
-- 0009 refund effects, 0010 replacement orders), so it lands here.
--
-- `reviews` itself needs no new column: it has no store_id/rider_id
-- (the order carries both), no status (so no moderation state to
-- honour), and `guard_review` (0001) already enforces the order's
-- customer, delivered-only, rider-rating-only-with-a-rider and
-- UNIQUE(order_id) one-review-per-order. This migration adds:
--
--   * maintain_review_ratings(): an AFTER trigger on reviews
--     (insert, rating/order update, delete) that recomputes the
--     affected store's and rider's average/count from the reviews
--     table itself — never an increment, so an edit or delete by
--     any writer lands on the same truth an insert does. Averages
--     are round(avg, 2) over the non-null ratings (both rating
--     columns are nullable in 0001; a review that rated only the
--     store does not dilute the rider), count is the non-null
--     count, and zero reviews is 0.00/0, the column defaults.
--   * Lock-first ordering: the trigger locks the affected store
--     rows, then rider rows, in id order BEFORE aggregating.
--     Without that, two concurrent reviews of one store each
--     aggregate over a snapshot missing the other's uncommitted
--     row and the last writer wins with a count of one. With it,
--     the second transaction waits, then aggregates over both.
--     Store-before-rider in id order is the one lock order every
--     review write takes, so review writes cannot deadlock each
--     other.
--   * guard_store_rating()/guard_rider_rating(): BEFORE UPDATE OF
--     the rating columns, refusing any value that is not the
--     aggregate the reviews justify. app_backend holds table-level
--     UPDATE on stores/riders (it runs both consoles), and a
--     column-level REVOKE cannot subtract from a table grant, so
--     the guard is what makes the rating columns trigger-owned —
--     the payments transition-guard pattern (0008), not a GUC flag
--     application code could set. Insert-time values are not
--     guarded: fixtures seed a plausible rating on a new store,
--     and the first real review (or the backfill below) replaces
--     it with the truth.
--   * guard_review widened to UPDATE: repointing a review at
--     another order/customer, or adding a rider rating, re-judges
--     the 0001 rules instead of only inserts being judged.
--   * A backfill recomputing every store/rider from existing
--     reviews, so seeded or hand-set ratings with no reviews
--     behind them reset to 0.00/0 rather than surviving as fact.
--   * The two list indexes the T5.08 reads keyset on: a customer's
--     reviews and the global newest-first walk the public store
--     list filters (the store scope itself rides orders'
--     idx_orders_store_status prefix + the reviews order_id
--     unique).
--
-- All three functions are SECURITY DEFINER with a pinned
-- search_path (the trigger-internal pattern of audit_row_change /
-- apply_wallet_txn, roadmap §4.1) and EXECUTE is revoked from
-- PUBLIC and app_backend: trigger firing does not consult EXECUTE,
-- and no caller may recompute or probe ratings by calling them.
--
-- Forward-only. Do NOT add BEGIN;/COMMIT; — scripts/db.mjs applies
-- each file with `psql -1 -f`, which already wraps it in a
-- transaction.
-- =====================================================================

-- 1) List indexes -------------------------------------------------------------

CREATE INDEX idx_reviews_customer_created
  ON reviews(customer_id, created_at DESC, id DESC);
CREATE INDEX idx_reviews_created
  ON reviews(created_at DESC, id DESC);

-- 2) The recompute trigger ----------------------------------------------------

CREATE FUNCTION maintain_review_ratings() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_store_ids UUID[];
  v_rider_ids UUID[];
  v_id        UUID;
  v_avg       NUMERIC;
  v_count     INT;
BEGIN
  -- The affected stores/riders: OLD and NEW orders both, so an
  -- update that repoints a review (owner-role only; the API never
  -- edits) settles both sides. Delivered orders always carry a
  -- rider (chk_rider_present), but a review's rider_rating may
  -- still be null, and the aggregate counts only non-null ratings.
  SELECT array_agg(DISTINCT o.store_id),
         array_agg(DISTINCT o.rider_id) FILTER (WHERE o.rider_id IS NOT NULL)
    INTO v_store_ids, v_rider_ids
    FROM orders o
   WHERE o.id IN (CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.order_id END,
                  CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.order_id END);

  -- Lock first, aggregate second (see header): stores then riders,
  -- each in id order, is the single lock order for review writes.
  PERFORM 1 FROM stores WHERE id = ANY (v_store_ids) ORDER BY id FOR UPDATE;
  IF v_rider_ids IS NOT NULL THEN
    PERFORM 1 FROM riders WHERE id = ANY (v_rider_ids) ORDER BY id FOR UPDATE;
  END IF;

  FOREACH v_id IN ARRAY v_store_ids LOOP
    SELECT COALESCE(round(avg(r.store_rating), 2), 0), count(r.store_rating)::int
      INTO v_avg, v_count
      FROM reviews r
      JOIN orders o ON o.id = r.order_id
     WHERE o.store_id = v_id;
    UPDATE stores
       SET rating_avg = v_avg, rating_count = v_count
     WHERE id = v_id
       AND (rating_avg, rating_count) IS DISTINCT FROM (v_avg, v_count);
  END LOOP;

  IF v_rider_ids IS NOT NULL THEN
    FOREACH v_id IN ARRAY v_rider_ids LOOP
      SELECT COALESCE(round(avg(r.rider_rating), 2), 0), count(r.rider_rating)::int
        INTO v_avg, v_count
        FROM reviews r
        JOIN orders o ON o.id = r.order_id
       WHERE o.rider_id = v_id;
      UPDATE riders
         SET rating_avg = v_avg, rating_count = v_count
       WHERE id = v_id
         AND (rating_avg, rating_count) IS DISTINCT FROM (v_avg, v_count);
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_review_ratings
  AFTER INSERT OR DELETE OR UPDATE OF store_rating, rider_rating, order_id
  ON reviews
  FOR EACH ROW EXECUTE FUNCTION maintain_review_ratings();

-- 3) Backfill -----------------------------------------------------------------
--
-- Every store/rider to the aggregate its reviews justify. Runs
-- before the guards exist; the values would pass them anyway.

UPDATE stores s
   SET rating_avg = agg.avg, rating_count = agg.cnt
  FROM (SELECT s2.id,
               COALESCE(round(avg(r.store_rating), 2), 0) AS avg,
               count(r.store_rating)::int AS cnt
          FROM stores s2
          LEFT JOIN orders o ON o.store_id = s2.id
          LEFT JOIN reviews r ON r.order_id = o.id
         GROUP BY s2.id) agg
 WHERE agg.id = s.id
   AND (s.rating_avg, s.rating_count) IS DISTINCT FROM (agg.avg, agg.cnt);

UPDATE riders rd
   SET rating_avg = agg.avg, rating_count = agg.cnt
  FROM (SELECT rd2.id,
               COALESCE(round(avg(r.rider_rating), 2), 0) AS avg,
               count(r.rider_rating)::int AS cnt
          FROM riders rd2
          LEFT JOIN orders o ON o.rider_id = rd2.id
          LEFT JOIN reviews r ON r.order_id = o.id
         GROUP BY rd2.id) agg
 WHERE agg.id = rd.id
   AND (rd.rating_avg, rd.rating_count) IS DISTINCT FROM (agg.avg, agg.cnt);

-- 4) Rating-column guards -----------------------------------------------------
--
-- The rating columns are trigger-owned: a direct UPDATE may only
-- write the value the reviews already justify (which is exactly
-- what maintain_review_ratings writes, so its own updates pass).
-- Anything else — a console bug, a hand-set 5.00 — is refused
-- rather than displayed until the next review happens to fix it.

CREATE FUNCTION guard_store_rating() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_avg NUMERIC; v_count INT;
BEGIN
  SELECT COALESCE(round(avg(r.store_rating), 2), 0), count(r.store_rating)::int
    INTO v_avg, v_count
    FROM reviews r
    JOIN orders o ON o.id = r.order_id
   WHERE o.store_id = NEW.id;
  IF (NEW.rating_avg, NEW.rating_count) IS DISTINCT FROM (v_avg, v_count) THEN
    RAISE EXCEPTION 'store rating is maintained by reviews';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_store_rating
  BEFORE UPDATE OF rating_avg, rating_count ON stores
  FOR EACH ROW EXECUTE FUNCTION guard_store_rating();

CREATE FUNCTION guard_rider_rating() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_avg NUMERIC; v_count INT;
BEGIN
  SELECT COALESCE(round(avg(r.rider_rating), 2), 0), count(r.rider_rating)::int
    INTO v_avg, v_count
    FROM reviews r
    JOIN orders o ON o.id = r.order_id
   WHERE o.rider_id = NEW.id;
  IF (NEW.rating_avg, NEW.rating_count) IS DISTINCT FROM (v_avg, v_count) THEN
    RAISE EXCEPTION 'rider rating is maintained by reviews';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_rider_rating
  BEFORE UPDATE OF rating_avg, rating_count ON riders
  FOR EACH ROW EXECUTE FUNCTION guard_rider_rating();

-- 5) guard_review on update too -----------------------------------------------
--
-- 0001 judged inserts only. The API offers no edit, but an
-- owner-role correction that repoints a review or adds a rider
-- rating must re-clear the same rules, or the aggregates above
-- would faithfully maintain a review that should not exist. The
-- function body is 0001 verbatim; only the trigger widens.

DROP TRIGGER trg_review_guard ON reviews;
CREATE TRIGGER trg_review_guard
  BEFORE INSERT OR UPDATE OF order_id, customer_id, rider_rating ON reviews
  FOR EACH ROW EXECUTE FUNCTION guard_review();

-- 6) EXECUTE lockdown (0004 pattern) ------------------------------------------

REVOKE ALL ON FUNCTION maintain_review_ratings() FROM PUBLIC;
REVOKE ALL ON FUNCTION guard_store_rating() FROM PUBLIC;
REVOKE ALL ON FUNCTION guard_rider_rating() FROM PUBLIC;
REVOKE ALL ON FUNCTION guard_review() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    RAISE NOTICE 'role app_backend does not exist; skipping function revokes';
    RETURN;
  END IF;
  REVOKE ALL ON FUNCTION maintain_review_ratings() FROM app_backend;
  REVOKE ALL ON FUNCTION guard_store_rating() FROM app_backend;
  REVOKE ALL ON FUNCTION guard_rider_rating() FROM app_backend;
  REVOKE ALL ON FUNCTION guard_review() FROM app_backend;
END $$;
