-- 0025 rider registration drafts / SLA / rejection codes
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

INSERT INTO users(id, phone, full_name, role, status) VALUES
  ('00000000-0000-4000-8000-000000009501', '+9779800099501', 'Draft Rider', 'rider', 'active'),
  ('00000000-0000-4000-8000-000000009502', '+9779800099502', 'Draft Rider Two', 'rider', 'active');
INSERT INTO rider_registration_drafts(user_id, citizenship_no_enc, citizenship_no_hash,
  license_no_enc, license_no_hash, vehicle_number)
VALUES ('00000000-0000-4000-8000-000000009501', '\x01', '\xaa01', '\x02', '\xbb01', 'BA9PA9501');
SELECT pg_temp.chk('R1 draft defaults to draft step 1',
  (SELECT status = 'draft' AND current_step = 1 FROM rider_registration_drafts
    WHERE user_id = '00000000-0000-4000-8000-000000009501'));
SELECT pg_temp.err('R2 duplicate citizenship hash across live drafts refused',
  $q$INSERT INTO rider_registration_drafts(user_id, citizenship_no_enc, citizenship_no_hash)
     VALUES ('00000000-0000-4000-8000-000000009502', '\x03', '\xaa01')$q$, 'uq_draft_citizenship_hash');
SELECT pg_temp.err('R3 duplicate vehicle number across live drafts refused',
  $q$INSERT INTO rider_registration_drafts(user_id, vehicle_number)
     VALUES ('00000000-0000-4000-8000-000000009502', 'BA9PA9501')$q$, 'uq_draft_vehicle_number');
SELECT pg_temp.err('R4 identity half without its hash refused',
  $q$INSERT INTO rider_registration_drafts(user_id, citizenship_no_enc)
     VALUES ('00000000-0000-4000-8000-000000009502', '\x03')$q$, 'chk_draft_citizenship_pair');
SELECT pg_temp.err('R5 rejected draft needs a rejection code',
  $q$UPDATE rider_registration_drafts SET status = 'rejected', submitted_at = now()
      WHERE user_id = '00000000-0000-4000-8000-000000009501'$q$, 'chk_draft_rejection_code');
SELECT pg_temp.err('R6 unknown rejection code refused',
  $q$UPDATE rider_registration_drafts
        SET status = 'rejected', submitted_at = now(), rejection_reason_code = 'whatever'
      WHERE user_id = '00000000-0000-4000-8000-000000009501'$q$, 'rejection_reason_code');
INSERT INTO rider_registration_documents(draft_id, doc_type, file_key)
SELECT id, 'vehicle_photo', 'kyc/vehicle.jpg' FROM rider_registration_drafts
 WHERE user_id = '00000000-0000-4000-8000-000000009501';
SELECT pg_temp.chk('R7 vehicle_photo document type accepted',
  EXISTS (SELECT 1 FROM rider_registration_documents WHERE doc_type = 'vehicle_photo'));
SELECT pg_temp.chk('R8 review SLA setting seeded at 48h',
  setting_num('rider_kyc_review_sla_hours', 0) = 48);
SELECT pg_temp.chk('R9 riders carry SLA + rejection-code columns',
  EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'riders' AND column_name = 'kyc_sla_due_at')
  AND EXISTS (SELECT 1 FROM information_schema.columns
           WHERE table_name = 'riders' AND column_name = 'kyc_rejection_reason_code'));
SELECT pg_temp.chk('R10 audit snapshot redacts identity columns',
  NOT EXISTS (SELECT 1 FROM audit_logs
               WHERE entity_type = 'rider_registration_drafts'
                 AND (new_data ? 'citizenship_no_enc' OR new_data ? 'citizenship_no_hash')));

SELECT CASE WHEN ok THEN 'PASS ' ELSE 'FAIL ' END || name
       || CASE WHEN ok OR detail = '' THEN '' ELSE '   <-- ' || detail END
  FROM pg_temp.results ORDER BY seq;
SELECT '----';
SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed, ' || count(*) || ' total'
  FROM pg_temp.results;

ROLLBACK;
