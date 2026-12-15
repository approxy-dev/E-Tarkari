-- =====================================================================
-- 0026 — Package reservation (confirm-take hold), claim audit,
-- anti-hoarding limit (redesign Phase F).
--
-- A rider tapping a package first RESERVES it: a 15-minute hold
-- (setting `package_reservation_minutes`) to reach the store and
-- confirm-take. While a reservation is live the package is hidden
-- from other riders' available lists and cannot be reserved or
-- claimed by them; expiry releases it back to the pool. The partial
-- unique index is the race guard — two concurrent reservations for
-- one order cannot both land, whatever the API checked first.
-- Expiry is judged by `expires_at > now()` at read/claim time and
-- swept to `expired` by the API in the same transaction that next
-- touches the order (no cron dependency for correctness).
--
-- `package_claim_audit` is the append-only trail of reserve /
-- confirm / release / expire per package (audit_logs carries the
-- actor-level event too; this table is the queryable per-order
-- history Rider Admin shows). Anti-hoarding: a rider may hold at
-- most `rider_max_active_packages` live reservations + accepted
-- packages (default 2), enforced in the API under the rider row
-- lock and stated here as the setting of record.
--
-- Forward-only; no BEGIN;/COMMIT; (psql -1 wraps). DELETE revoked:
-- reservations and claim audit are history.
-- =====================================================================

CREATE TABLE package_reservations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id),
  rider_id     UUID NOT NULL REFERENCES riders(id),
  status       VARCHAR(20) NOT NULL DEFAULT 'reserved'
                 CHECK (status IN ('reserved', 'confirmed', 'released', 'expired')),
  reserved_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  released_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_reservation_window CHECK (expires_at > reserved_at),
  CONSTRAINT chk_reservation_confirmed_stamp
    CHECK ((status = 'confirmed') = (confirmed_at IS NOT NULL))
);

-- One live hold per package: the claim-race guard.
CREATE UNIQUE INDEX uq_package_reservation_live
  ON package_reservations (order_id) WHERE status = 'reserved';
CREATE INDEX idx_package_reservation_rider
  ON package_reservations (rider_id, status, expires_at);
CREATE INDEX idx_package_reservation_expiry
  ON package_reservations (expires_at) WHERE status = 'reserved';

CREATE TABLE package_claim_audit (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id       UUID NOT NULL REFERENCES orders(id),
  rider_id       UUID NOT NULL REFERENCES riders(id),
  reservation_id UUID REFERENCES package_reservations(id),
  action         VARCHAR(20) NOT NULL
                   CHECK (action IN ('reserved', 'confirmed', 'released', 'expired', 'claim_denied')),
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_package_claim_audit_order
  ON package_claim_audit (order_id, created_at DESC);
CREATE INDEX idx_package_claim_audit_rider
  ON package_claim_audit (rider_id, created_at DESC);

CREATE TRIGGER trg_package_reservations_updated
  BEFORE UPDATE ON package_reservations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO platform_settings (key, value, description) VALUES
  ('package_reservation_minutes', '15',
   'Minutes a rider package reservation (confirm-take hold) stays live before the package returns to the pool'),
  ('rider_max_active_packages', '2',
   'Anti-hoarding cap: live reservations plus accepted packages one rider may hold at once')
ON CONFLICT (key) DO NOTHING;

REVOKE DELETE ON package_reservations FROM app_backend;
REVOKE UPDATE, DELETE ON package_claim_audit FROM app_backend;
