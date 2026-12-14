-- =====================================================================
-- E-Tarkari SQL tests for migration 0005 (file_uploads, T3.02).
--
-- Runs as the migration role against a database that already has
-- 0001-0005 applied. Everything runs inside a transaction that is
-- rolled back, so this file leaves nothing behind.
--
-- Privilege facts are asserted through has_*_privilege() (no role
-- switch needed); db/tests/hardening_check.sql H23-H26 proves the same
-- refusals live as app_backend.
--
-- Prints "N passed, M failed, T total", the same summary format as
-- sql_tests_v5.sql, so db:test can aggregate both.
-- =====================================================================
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE results(seq serial, name text, ok boolean, detail text);

CREATE FUNCTION pg_temp.chk(p_name text, p_ok boolean, p_detail text DEFAULT '') RETURNS void AS $$
BEGIN INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, COALESCE(p_ok, false), p_detail); END $$ LANGUAGE plpgsql;

-- Runs a statement that must fail with a message matching p_pat.
CREATE FUNCTION pg_temp.err(p_name text, p_stmt text, p_pat text) RETURNS void AS $$
DECLARE v_ok boolean := false; v_msg text := 'NO ERROR (expected /' || p_pat || '/)';
BEGIN
  BEGIN
    EXECUTE p_stmt;
    EXECUTE 'SET CONSTRAINTS ALL IMMEDIATE';
    RAISE EXCEPTION 'rollback_marker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'rollback_marker' THEN v_ok := SQLERRM ~* p_pat; v_msg := SQLERRM; END IF;
  END;
  INSERT INTO pg_temp.results(name, ok, detail) VALUES (p_name, v_ok, CASE WHEN v_ok THEN '' ELSE v_msg END);
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$ LANGUAGE sql IMMUTABLE;

BEGIN;

INSERT INTO users(id, phone, full_name, role, status) VALUES
  (pg_temp.u(9101), '+9779800099101', 'Upload Test User', 'customer', 'active');

-- ===================== U. table shape and CHECKs =====================
INSERT INTO file_uploads(id, owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
VALUES (pg_temp.u(9201), pg_temp.u(9101), 'product_image',
        'product_image/00000000-0000-4000-8000-0000000000a1.jpg',
        'image/jpeg', 2048, now() + interval '1 hour');

SELECT pg_temp.chk('U1 a new grant starts pending with no confirmed_at',
  (SELECT status = 'pending' AND confirmed_at IS NULL AND created_at IS NOT NULL
     FROM file_uploads WHERE id = pg_temp.u(9201)));

SELECT pg_temp.err('U2 an unknown purpose is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'avatar', 'product_image/00000000-0000-4000-8000-0000000000a2.jpg',
             'image/jpeg', 10, now() + interval '1 hour')$q$,
  'check constraint');

SELECT pg_temp.err('U3 a storage key outside the server-generated shape is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'product_image', '../../etc/passwd',
             'image/jpeg', 10, now() + interval '1 hour')$q$,
  'check constraint');

SELECT pg_temp.err('U4 a duplicate storage key is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'product_image',
             'product_image/00000000-0000-4000-8000-0000000000a1.jpg',
             'image/jpeg', 10, now() + interval '1 hour')$q$,
  'duplicate key');

SELECT pg_temp.err('U5 a content type outside the allowlist is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'product_image',
             'product_image/00000000-0000-4000-8000-0000000000a3.jpg',
             'image/gif', 10, now() + interval '1 hour')$q$,
  'check constraint');

SELECT pg_temp.err('U6 a size above the 10 MiB ceiling is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'rider_document',
             'rider_document/00000000-0000-4000-8000-0000000000a4.pdf',
             'application/pdf', 10485761, now() + interval '1 hour')$q$,
  'check constraint');

SELECT pg_temp.err('U7 confirmed without confirmed_at is refused',
  $q$UPDATE file_uploads SET status = 'confirmed' WHERE id = pg_temp.u(9201)$q$,
  'chk_file_upload_confirmed_at');

SELECT pg_temp.err('U8 an unknown status is refused',
  $q$UPDATE file_uploads SET status = 'attached' WHERE id = pg_temp.u(9201)$q$,
  'check constraint');

SELECT pg_temp.err('U9 a key whose purpose prefix disagrees with the row is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'rider_document',
             'product_image/00000000-0000-4000-8000-0000000000a5.jpg',
             'image/jpeg', 10, now() + interval '1 hour')$q$,
  'chk_file_upload_key_matches');

SELECT pg_temp.err('U10 PDF outside rider_document is refused',
  $q$INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
     VALUES (pg_temp.u(9101), 'product_image',
             'product_image/00000000-0000-4000-8000-0000000000a6.pdf',
             'application/pdf', 10, now() + interval '1 hour')$q$,
  'chk_file_upload_key_matches');

-- ===================== P. privileges =====================
SELECT pg_temp.chk('P1 app_backend can insert only the grant columns',
  has_column_privilege('app_backend', 'file_uploads', 'owner_user_id', 'INSERT')
  AND has_column_privilege('app_backend', 'file_uploads', 'storage_key', 'INSERT')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'status', 'INSERT')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'confirmed_at', 'INSERT')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'created_at', 'INSERT'));

SELECT pg_temp.chk('P2 app_backend can update only status and confirmed_at',
  has_column_privilege('app_backend', 'file_uploads', 'status', 'UPDATE')
  AND has_column_privilege('app_backend', 'file_uploads', 'confirmed_at', 'UPDATE')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'owner_user_id', 'UPDATE')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'storage_key', 'UPDATE')
  AND NOT has_column_privilege('app_backend', 'file_uploads', 'size_bytes', 'UPDATE'));

SELECT pg_temp.chk('P3 app_backend cannot delete upload rows but can read them',
  NOT has_table_privilege('app_backend', 'file_uploads', 'DELETE')
  AND has_table_privilege('app_backend', 'file_uploads', 'SELECT'));

SELECT pg_temp.chk('P4 cleanup function: app_backend executes, PUBLIC does not, definer pinned',
  has_function_privilege('app_backend', 'delete_expired_file_uploads(timestamptz, integer)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'delete_expired_file_uploads(timestamptz, integer)', 'EXECUTE')
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']
         FROM pg_proc
        WHERE oid = 'delete_expired_file_uploads(timestamptz, integer)'::regprocedure));

-- ===================== C. expiry cleanup =====================
-- One of each: live pending, lapsed pending, marked expired, confirmed
-- with a lapsed window (confirmed files do not expire).
INSERT INTO file_uploads(id, owner_user_id, purpose, storage_key, content_type, size_bytes, status, expires_at, confirmed_at)
VALUES
  (pg_temp.u(9202), pg_temp.u(9101), 'return_photo',
   'return_photo/00000000-0000-4000-8000-0000000000b1.jpg',
   'image/jpeg', 100, 'pending', now() - interval '1 minute', NULL),
  (pg_temp.u(9203), pg_temp.u(9101), 'return_photo',
   'return_photo/00000000-0000-4000-8000-0000000000b2.jpg',
   'image/jpeg', 100, 'expired', now() - interval '2 hours', NULL),
  (pg_temp.u(9204), pg_temp.u(9101), 'product_image',
   'product_image/00000000-0000-4000-8000-0000000000b3.jpg',
   'image/jpeg', 100, 'confirmed', now() - interval '2 hours', now() - interval '2 hours');

CREATE TEMP TABLE cleaned AS SELECT * FROM delete_expired_file_uploads(now(), 500);

SELECT pg_temp.chk('C1 cleanup returns exactly the lapsed pending and expired keys',
  (SELECT count(*) FROM cleaned) = 2
  AND EXISTS (SELECT 1 FROM cleaned
               WHERE storage_key = 'return_photo/00000000-0000-4000-8000-0000000000b1.jpg')
  AND EXISTS (SELECT 1 FROM cleaned
               WHERE storage_key = 'return_photo/00000000-0000-4000-8000-0000000000b2.jpg'));

SELECT pg_temp.chk('C2 live pending and confirmed rows survive cleanup',
  EXISTS (SELECT 1 FROM file_uploads WHERE id = pg_temp.u(9201))
  AND EXISTS (SELECT 1 FROM file_uploads WHERE id = pg_temp.u(9204))
  AND NOT EXISTS (SELECT 1 FROM file_uploads WHERE id IN (pg_temp.u(9202), pg_temp.u(9203))));

SELECT pg_temp.chk('C3 cleanup is idempotent',
  (SELECT count(*) FROM delete_expired_file_uploads(now(), 500)) = 0);

-- The batch limit bounds one run.
INSERT INTO file_uploads(owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
SELECT pg_temp.u(9101), 'return_photo',
       'return_photo/00000000-0000-4000-8000-' || lpad((300 + n)::text, 12, '0') || '.jpg',
       'image/jpeg', 100, now() - interval '1 hour'
  FROM generate_series(1, 3) n;

SELECT pg_temp.chk('C4 cleanup honours the batch limit',
  (SELECT count(*) FROM delete_expired_file_uploads(now(), 2)) = 2
  AND (SELECT count(*) FROM delete_expired_file_uploads(now(), 2)) = 1);

-- ===================== report =====================
SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
