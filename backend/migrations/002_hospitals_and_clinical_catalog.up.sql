-- 002_hospitals_and_clinical_catalog.up.sql
-- Creates hospital directory and normalised clinical category/capability catalog.

CREATE TABLE hospitals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  facility_type TEXT NOT NULL CHECK (
    facility_type IN ('TERTIARY', 'SECONDARY', 'PRIMARY', 'SPECIALTY', 'TRAUMA_CENTER', 'CLINIC')
  ),
  address_line TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  postal_code TEXT,
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  emergency_phone TEXT NOT NULL,
  switchboard_phone TEXT,
  trauma_level TEXT NOT NULL DEFAULT 'NONE' CHECK (
    trauma_level IN ('LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'BASIC', 'NONE')
  ),
  is_24x7 BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  directory_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hospitals_location_gist ON hospitals USING GIST (location);
CREATE INDEX idx_hospitals_active_city ON hospitals (is_active, city);
CREATE INDEX idx_hospitals_trauma_level ON hospitals (trauma_level);

CREATE TRIGGER trg_hospitals_updated_at
  BEFORE UPDATE ON hospitals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE clinical_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_clinical_categories_active_sort ON clinical_categories (is_active, sort_order);

CREATE TRIGGER trg_clinical_categories_updated_at
  BEFORE UPDATE ON clinical_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE clinical_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES clinical_categories (id) ON DELETE RESTRICT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_clinical_capabilities_category_active ON clinical_capabilities (category_id, is_active);

CREATE TRIGGER trg_clinical_capabilities_updated_at
  BEFORE UPDATE ON clinical_capabilities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
