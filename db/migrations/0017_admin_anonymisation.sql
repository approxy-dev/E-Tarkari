-- =====================================================================
-- 0017 — Admin-mediated account anonymisation (T7.01, ADR 0023).
--
-- Two things the API cannot do as `app_backend` today:
--
--   * Remove a console user's credential material. 0003 revoked
--     DELETE on `user_mfa` and UPDATE/DELETE on
--     `user_recovery_codes`; the one escape hatch,
--     `revoke_recovery_codes()` (0004), refuses when the
--     transaction actor is anybody but the user themselves —
--     exactly wrong for an admin anonymising an owner/staff
--     account, where the actor is the admin. Anonymising the
--     `users` row while leaving a live TOTP secret and unused
--     recovery codes behind would keep credential material for a
--     person the platform has erased.
--   * Anonymise without copying the erased PII into the audit
--     trail. The 0001 `audit_row_change()` triggers copy the
--     whole old/new row (minus a redaction list): on `users`
--     only `password_hash` was redacted, so a status/deleted
--     update writes the full name, email and phone into
--     `audit_logs.old_data` — retained for years, readable by
--     more roles. That already applied to suspend and customer
--     self-delete; anonymisation makes it untenable (the scrub
--     would preserve exactly what it removes, one table over).
--     The same shape on `stores` (phone/email/address/
--     registration number) and `riders` (address, vehicle
--     number, pins, rejection reason) is closed in the same
--     pass: roadmap §3 rule 8 already forbids full phone
--     numbers in audit payloads.
--
-- Forward-only. No BEGIN;/COMMIT; — scripts/db.mjs applies each
-- file with `psql -1 -f` (the 0002 precedent).
-- =====================================================================

-- 1) Credential removal for anonymisation ------------------------------
--
-- Deletes the user's `user_mfa` row (the TOTP secret, enabled or
-- not) and every UNUSED recovery code, returning what went as
-- JSONB so the API can audit counts without a second read. Used
-- recovery-code rows stay, like `revoke_recovery_codes()`: they
-- are unspendable and are the evidence a code was spent.
--
-- SECURITY DEFINER because app_backend has no DELETE on either
-- table (0003); search_path pinned, like the 0003/0004 functions.
--
-- Actor guard, widened from 0004's shape by exactly the admin
-- case: when the transaction declares an actor (`app.user_id`,
-- set by DbService.withTx on every API write) it must be the
-- user themselves OR a live admin. An empty/unset actor is
-- allowed so the owner role (ops, SQL tests, migrations) can
-- revoke without impersonating anybody — the same trust
-- boundary `revoke_recovery_codes()` already sits on (an
-- attacker with raw SQL as app_backend could set_config the
-- actor first; this guard turns an API bug naming the wrong
-- user into a loud failure, it is not an injection defence).
CREATE FUNCTION revoke_user_credentials(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor TEXT := current_setting('app.user_id', true);
  v_mfa INT;
  v_codes INT;
BEGIN
  IF v_actor IS NOT NULL AND v_actor <> '' AND v_actor <> p_user_id::text
     AND NOT EXISTS (
       SELECT 1 FROM users
        WHERE id = v_actor::uuid
          AND role = 'admin'
          AND status = 'active'
          AND deleted_at IS NULL
     ) THEN
    RAISE EXCEPTION 'credentials can only be revoked for the acting user or by an admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM user_mfa WHERE user_id = p_user_id;
  GET DIAGNOSTICS v_mfa = ROW_COUNT;
  DELETE FROM user_recovery_codes
   WHERE user_id = p_user_id
     AND used_at IS NULL;
  GET DIAGNOSTICS v_codes = ROW_COUNT;
  RETURN jsonb_build_object(
    'mfaRemoved', v_mfa > 0,
    'recoveryCodesRemoved', v_codes
  );
END;
$$;

REVOKE ALL ON FUNCTION revoke_user_credentials(UUID) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    GRANT EXECUTE ON FUNCTION revoke_user_credentials(UUID) TO app_backend;
  END IF;
END $$;

-- 2) Audit-trigger redaction: no PII in old_data/new_data -------------
--
-- The trigger function and its WHEN clauses are 0001's, verbatim;
-- only the redaction argument grows. Recreating a trigger does
-- not rewrite history: rows already in `audit_logs` keep what
-- they copied (retention/redaction of historical rows is an ops
-- decision, noted in phase7-notes §1 — the append-only trigger
-- refuses UPDATE even to the owner role through SQL).
--
-- `users`: name, email and phone join `password_hash`. The
-- remaining payload (id, role, status, language, timestamps,
-- verification stamps) is the decision record the trail exists
-- for; who the person was is what anonymisation removes.
DROP TRIGGER trg_audit_users_u ON users;
CREATE TRIGGER trg_audit_users_u AFTER UPDATE ON users FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.phone IS DISTINCT FROM NEW.phone OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
  EXECUTE FUNCTION audit_row_change('password_hash,phone,email,full_name');

-- `stores`: contact and premises identifiers join the redaction.
-- Names and slug stay — a store is a business record customers
-- ordered from, and the trail of its approval/suspension/closure
-- is meaningless without knowing which store it was.
DROP TRIGGER trg_audit_stores_i ON stores;
CREATE TRIGGER trg_audit_stores_i AFTER INSERT ON stores FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('phone,email,address_text,address_text_ne,registration_number,location');
DROP TRIGGER trg_audit_stores_u ON stores;
CREATE TRIGGER trg_audit_stores_u AFTER UPDATE ON stores FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.commission_rate IS DISTINCT FROM NEW.commission_rate
     OR OLD.is_open IS DISTINCT FROM NEW.is_open OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
     OR OLD.min_order_amount IS DISTINCT FROM NEW.min_order_amount)
  EXECUTE FUNCTION audit_row_change('phone,email,address_text,address_text_ne,registration_number,location');

-- `riders`: the identity enc/hash pair was already redacted
-- (0001); home address, both pins, the vehicle plate and the
-- free-text rejection reason join it.
DROP TRIGGER trg_audit_riders_i ON riders;
CREATE TRIGGER trg_audit_riders_i AFTER INSERT ON riders FOR EACH ROW
  EXECUTE FUNCTION audit_row_change('citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash,address_text,home_location,current_location,vehicle_number,kyc_rejection_reason');
DROP TRIGGER trg_audit_riders_u ON riders;
CREATE TRIGGER trg_audit_riders_u AFTER UPDATE ON riders FOR EACH ROW
  WHEN (OLD.kyc_status IS DISTINCT FROM NEW.kyc_status OR OLD.rider_commission_rate IS DISTINCT FROM NEW.rider_commission_rate
     OR OLD.per_delivery_bonus IS DISTINCT FROM NEW.per_delivery_bonus OR OLD.license_expiry IS DISTINCT FROM NEW.license_expiry
     OR OLD.vehicle_number IS DISTINCT FROM NEW.vehicle_number)
  EXECUTE FUNCTION audit_row_change('citizenship_no_enc,citizenship_no_hash,license_no_enc,license_no_hash,address_text,home_location,current_location,vehicle_number,kyc_rejection_reason');
