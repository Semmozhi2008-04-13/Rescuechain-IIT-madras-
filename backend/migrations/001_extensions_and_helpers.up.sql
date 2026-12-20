-- 001_extensions_and_helpers.up.sql
-- Enables required extensions and creates shared trigger functions.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;

-- Automatically updates updated_at columns on row modification.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- Enforces append-only immutability for historical/audit tables.
CREATE OR REPLACE FUNCTION prevent_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % operations are prohibited', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '55000';
END;
$$;
