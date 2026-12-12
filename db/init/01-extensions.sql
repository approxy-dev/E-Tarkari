-- Runs once, on first container start, as the PostgreSQL superuser.
-- Extensions are required by Table_05.sql (PostGIS for geography, citext for
-- case-insensitive email, pg_trgm for Romanized/Nepali product search).
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The API's least-privilege role. Migrations run as the owner (the POSTGRES_USER).
-- Table-level grants are applied by scripts/db.mjs and hardening_check.sql.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_backend') THEN
    CREATE ROLE app_backend LOGIN PASSWORD 'app_backend_dev_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_backend;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_backend;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_backend;
