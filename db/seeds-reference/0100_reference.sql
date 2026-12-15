-- =====================================================================
-- E-Tarkari production reference data (T11.10).
--
-- The ONLY seed that may run against production:
--   pnpm db:seed-reference
--
-- It contains no users, stores, riders, products or banners — the
-- pilot store and its riders are onboarded through the real flows
-- (docs/runbooks/pilot.md), and banners are admin-created once a
-- real image exists (banners.image_url is NOT NULL; a placeholder
-- banner in production would be a broken home screen).
--
-- Everything here already arrives with the migrations (0001 baseline
-- categories + settings, 0007/0012/0016 settings). This file exists
-- so a production database can be *repaired to* that reference state
-- — a category or setting deleted by hand comes back — without
-- re-running migrations and without the demo seed, which
-- `pnpm db:seed` refuses in production.
--
-- Idempotent and non-destructive by construction: every insert is
-- ON CONFLICT DO NOTHING, so an admin-edited name, commission or
-- support phone is never overwritten by re-running this. The flip
-- side is deliberate too: this seed cannot *change* a value, only
-- restore a missing one. Changing policy is the admin console /
-- policy sign-off (docs/policy-signoff.md), not a seed.
--
-- Refuses to run when demo-seed rows are present: a database that
-- was demo-seeded is not a production database, and quietly adding
-- reference rows to it would bless it as one. Rebuild it instead
-- (docs/runbooks/data-protection.md §5, demo-admin removal).
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM users
     WHERE id IN ('00000000-0000-4000-8000-000000000001',
                  '00000000-0000-4000-8000-000000000002',
                  '00000000-0000-4000-8000-000000000003')
        OR phone IN ('+9779800000001', '+9779800000002', '+9779800000003')
  ) OR EXISTS (
    SELECT 1 FROM stores
     WHERE slug IN ('fresh-tarkari-thamel', 'green-basket-baneshwor',
                    'fresh-tarkari-balaju', 'fresh-tarkari-kalanki',
                    'pending-pasal-koteshwor')
  ) THEN
    RAISE EXCEPTION
      'reference seed refused: demo-seed users/stores are present; '
      'this database is not production-shaped (rebuild it, do not seed over it)';
  END IF;
END $$;

-- Platform categories (0001 §13). Slug is the conflict target:
-- names/sort order an admin changed stay changed.
INSERT INTO categories (name_en, name_ne, slug, sort_order, image_url) VALUES
  ('Leafy Greens',    'पाते सागसब्जी',   'leafy-greens',    1, '/api/v1/default-images/categories/leafy-greens.webp'),
  ('Root Vegetables', 'जरा तरकारी',      'root-vegetables', 2, '/api/v1/default-images/categories/root-vegetables.webp'),
  ('Gourds & Squash', 'लौका र फर्सी',    'gourds-squash',   3, '/api/v1/default-images/categories/gourds-squash.webp'),
  ('Beans & Peas',    'सिमी र केराउ',    'beans-peas',      4, '/api/v1/default-images/categories/beans-peas.webp'),
  ('Tomato & Chili',  'गोलभेडा र खुर्सानी','tomato-chili',   5, '/api/v1/default-images/categories/tomato-chili.webp'),
  ('Fruits',          'फलफूल',           'fruits',          6, '/api/v1/default-images/categories/fruits.webp'),
  ('Herbs & Spices',  'जडीबुटी र मसला',  'herbs-spices',    7, '/api/v1/default-images/categories/herbs-spices.webp'),
  ('Eggs & Dairy',    'अण्डा र दुध',     'eggs-dairy',      8, '/api/v1/default-images/categories/eggs-dairy.webp')
ON CONFLICT (slug) DO NOTHING;

-- Platform settings (0001 §13 + 0007 + 0012 + 0016). Defaults are
-- the engineering defaults; the policy values Boss signs off
-- (docs/policy-signoff.md) are set through the admin console and
-- then survive re-runs of this seed untouched.
INSERT INTO platform_settings (key, value, description) VALUES
  ('default_store_commission_pct', '10',    'Default commission % copied to new stores'),
  ('default_rider_commission_pct', '85',    'Default % of the delivery fee a new rider keeps (Boss model: 85% + Rs 15)'),
  ('default_rider_per_delivery_bonus', '15', 'Per-delivery bonus (NPR) seeded onto a new rider profile'),
  ('rider_kyc_review_sla_hours',   '48',    'Hours from rider registration submit within which KYC review should be decided'),
  ('package_reservation_minutes',  '15',    'Minutes a rider package reservation (confirm-take hold) stays live'),
  ('rider_max_active_packages',    '2',     'Anti-hoarding cap: live reservations plus accepted packages per rider'),
  ('cod_deposit_deadline_hour',    '21',    'Kathmandu hour by which collected COD cash must be deposited (21 = 9 PM)'),
  ('cod_cap_amount',               '5000',  'Maximum COD cash (NPR) a rider may hold before auto-offline'),
  ('cod_overdue_auto_offline',     'true',  'Force riders with overdue COD cash offline'),
  ('weight_tolerance_pct',         '5',     'COD items may be packed up to this % above the ordered quantity (prepaid: 0)'),
  ('cod_enabled',                  'true',  'Cash on delivery available'),
  ('maintenance_mode',             'false', 'Apps show a maintenance screen'),
  ('min_app_version',              '{"android":"1.0.0","ios":"1.0.0"}', 'Force-update gate for the mobile apps'),
  ('support_phone',                '""',    'Shown in the apps'),
  ('default_language',             '"ne"',  'Language for new users'),
  ('order_accept_timeout_minutes', '30',    'Minutes a store has to accept a pending order before the order-expiry job auto-cancels it (store_timeout)'),
  ('dispatch_radius_m',            '5000',  'Metres from the store within which online KYC riders are offered a ready order (push dispatch)'),
  ('stale_ready_order_alert_minutes', '15', 'Minutes an order may sit ready_for_pickup with no accepted rider assignment before the stale-ready-order-alert job alerts operations and re-dispatches')
ON CONFLICT (key) DO NOTHING;

COMMIT;
