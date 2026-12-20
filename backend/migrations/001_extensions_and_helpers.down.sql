-- 001_extensions_and_helpers.down.sql
DROP FUNCTION IF EXISTS prevent_modification();
DROP FUNCTION IF EXISTS set_updated_at();
-- Intentionally do not DROP EXTENSION postgis/pgcrypto automatically in case other schemas share them.
