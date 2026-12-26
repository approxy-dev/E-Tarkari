-- 0035 rider deletion requests
-- Runs on a migrated + demo-seeded DB (db:verify order); rolled back.
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.err(p_name text, p_sql text, p_match text) RETURNS void AS $$
BEGIN
  BEGIN EXECUTE p_sql;
    INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, false, 'NO ERROR (expected /' || p_match || '/)');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO pg_temp.results(name, ok, detail)
    VALUES (p_name, SQLERRM ILIKE '%' || p_match || '%', SQLERRM);
  END;
END $$ LANGUAGE plpgsql;

BEGIN;

-- Seeded Rider One asks for deletion.
INSERT INTO rider_deletion_requests(rider_user_id, reason)
VALUES ('00000000-0000-4000-8000-000000000021', 'Leaving the platform');
SELECT pg_temp.chk('D1 pending request accepted with a reason',
  EXISTS (SELECT 1 FROM rider_deletion_requests
           WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'
             AND status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL));

SELECT pg_temp.err('D2 second pending request for the same rider refused',
  $q$INSERT INTO rider_deletion_requests(rider_user_id)
     VALUES ('00000000-0000-4000-8000-000000000021')$q$,
  'uq_rider_deletion_request_pending');

SELECT pg_temp.err('D3 unknown status refused',
  $q$INSERT INTO rider_deletion_requests(rider_user_id, status)
     VALUES ('00000000-0000-4000-8000-000000000022', 'deleted')$q$,
  'violates check constraint');

SELECT pg_temp.err('D4 blank reason refused',
  $q$INSERT INTO rider_deletion_requests(rider_user_id, reason)
     VALUES ('00000000-0000-4000-8000-000000000022', '   ')$q$,
  'chk_rider_deletion_reason');

SELECT pg_temp.err('D5 rejection without a review reason refused',
  $q$UPDATE rider_deletion_requests
        SET status = 'rejected', reviewed_at = now(),
            reviewed_by = '00000000-0000-4000-8000-000000000001'
      WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'$q$,
  'chk_rider_deletion_review_reason');

SELECT pg_temp.err('D6 approval without a reviewer refused',
  $q$UPDATE rider_deletion_requests
        SET status = 'approved', reviewed_at = now()
      WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'$q$,
  'chk_rider_deletion_review_stamp');

-- The rider withdraws: cancelled is stamped but has no reviewer, and
-- afterwards a fresh request may be made (history kept, not erased).
UPDATE rider_deletion_requests
   SET status = 'cancelled', reviewed_at = now()
 WHERE rider_user_id = '00000000-0000-4000-8000-000000000021';
INSERT INTO rider_deletion_requests(rider_user_id)
VALUES ('00000000-0000-4000-8000-000000000021');
SELECT pg_temp.chk('D7 cancel then re-ask keeps both rows',
  (SELECT count(*) = 2 FROM rider_deletion_requests
    WHERE rider_user_id = '00000000-0000-4000-8000-000000000021')
  AND EXISTS (SELECT 1 FROM rider_deletion_requests
               WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'
                 AND status = 'cancelled' AND reviewed_by IS NULL)
  AND EXISTS (SELECT 1 FROM rider_deletion_requests
               WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'
                 AND status = 'pending' AND reason IS NULL));

-- An admin rejection with a reason lands, stamped and reviewed.
UPDATE rider_deletion_requests
   SET status = 'rejected', reviewed_at = now(),
       reviewed_by = '00000000-0000-4000-8000-000000000001',
       review_reason = 'COD still outstanding'
 WHERE rider_user_id = '00000000-0000-4000-8000-000000000021' AND status = 'pending';
SELECT pg_temp.chk('D8 admin rejection recorded with reviewer and reason',
  EXISTS (SELECT 1 FROM rider_deletion_requests
           WHERE rider_user_id = '00000000-0000-4000-8000-000000000021'
             AND status = 'rejected'
             AND reviewed_by = '00000000-0000-4000-8000-000000000001'
             AND review_reason = 'COD still outstanding'));

-- app_backend may read/insert/update but never delete history
-- (checked only where the role exists, e.g. local/Neon, not a bare
-- owner-only database).
SELECT pg_temp.chk('D9 app_backend grants: select/insert/update, no delete',
  NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend')
  OR (has_table_privilege('app_backend', 'rider_deletion_requests', 'SELECT')
      AND has_table_privilege('app_backend', 'rider_deletion_requests', 'INSERT')
      AND has_table_privilege('app_backend', 'rider_deletion_requests', 'UPDATE')
      AND NOT has_table_privilege('app_backend', 'rider_deletion_requests', 'DELETE')));

-- Temporary delete (stage 1): Rider Two is forced offline, then
-- trashed — suspended account plus the marker columns.
UPDATE riders SET status = 'offline'
 WHERE user_id = '00000000-0000-4000-8000-000000000022';
UPDATE users
   SET status = 'suspended', temporary_deleted_at = now(),
       temporary_deleted_by = '00000000-0000-4000-8000-000000000001',
       temporary_deleted_reason = 'Admin delete, stage one'
 WHERE id = '00000000-0000-4000-8000-000000000022';
SELECT pg_temp.chk('D10 temporary-deleted rider is suspended with marker stamps',
  EXISTS (SELECT 1 FROM users
           WHERE id = '00000000-0000-4000-8000-000000000022'
             AND status = 'suspended' AND deleted_at IS NULL
             AND temporary_deleted_at IS NOT NULL
             AND temporary_deleted_by = '00000000-0000-4000-8000-000000000001'));

SELECT pg_temp.err('D11 temporary-deleted account cannot be reactivated in place',
  $q$UPDATE users SET status = 'active'
      WHERE id = '00000000-0000-4000-8000-000000000022'$q$,
  'chk_users_temporary_deleted');

SELECT pg_temp.err('D12 temporary-deleted rider cannot go online',
  $q$UPDATE riders SET status = 'online'
      WHERE user_id = '00000000-0000-4000-8000-000000000022'$q$,
  'temporary-deleted');

SELECT pg_temp.err('D13 temporary-deleted rider cannot reserve a package',
  $q$INSERT INTO package_reservations(order_id, rider_id, expires_at)
     VALUES ('00000000-0000-4000-8000-000000001001',
             '00000000-0000-4000-8000-000000000122', now() + interval '15 minutes')$q$,
  'temporary-deleted');

SELECT pg_temp.err('D14 marker without a reason refused',
  $q$UPDATE users
        SET status = 'suspended', temporary_deleted_at = now(),
            temporary_deleted_by = '00000000-0000-4000-8000-000000000001',
            temporary_deleted_reason = NULL
      WHERE id = '00000000-0000-4000-8000-000000000023'$q$,
  'chk_users_temporary_deleted');

-- Restore: marker cleared and account active again in one update.
UPDATE users
   SET status = 'active', temporary_deleted_at = NULL,
       temporary_deleted_by = NULL, temporary_deleted_reason = NULL
 WHERE id = '00000000-0000-4000-8000-000000000022';
SELECT pg_temp.chk('D15 restore reactivates and clears the marker',
  EXISTS (SELECT 1 FROM users
           WHERE id = '00000000-0000-4000-8000-000000000022'
             AND status = 'active' AND temporary_deleted_at IS NULL
             AND temporary_deleted_by IS NULL
             AND temporary_deleted_reason IS NULL));
UPDATE riders SET status = 'online'
 WHERE user_id = '00000000-0000-4000-8000-000000000022';
SELECT pg_temp.chk('D16 restored rider may go online again',
  EXISTS (SELECT 1 FROM riders
           WHERE user_id = '00000000-0000-4000-8000-000000000022'
             AND status = 'online'));


SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;
ROLLBACK;
