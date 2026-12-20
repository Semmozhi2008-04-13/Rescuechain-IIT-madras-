-- 004_hospital_details.up.sql
-- Persistent hospital directory attributes (contacts, capabilities, equipment, specialists).
-- NOTE: None of these tables represent live incident-specific operational readiness.

CREATE TABLE hospital_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE CASCADE,
  contact_type TEXT NOT NULL CHECK (
    contact_type IN (
      'EMERGENCY_DESK',
      'REFERRAL_DESK',
      'ICU_DESK',
      'CARDIOLOGY_ONCALL',
      'NEURO_ONCALL',
      'TRAUMA_DESK',
      'BLOOD_BANK',
      'ADMIN',
      'OTHER'
    )
  ),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  extension TEXT,
  available_hours TEXT NOT NULL DEFAULT '24x7',
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_hospital_contacts_lookup ON hospital_contacts (hospital_id, contact_type)
  WHERE is_active = TRUE;

CREATE TRIGGER trg_hospital_contacts_updated_at
  BEFORE UPDATE ON hospital_contacts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hospital_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE CASCADE,
  capability_id UUID NOT NULL REFERENCES clinical_capabilities (id) ON DELETE RESTRICT,
  capability_level TEXT NOT NULL DEFAULT 'PRIMARY' CHECK (
    capability_level IN ('PRIMARY', 'SECONDARY', 'LIMITED')
  ),
  service_schedule TEXT NOT NULL DEFAULT '24X7' CHECK (
    service_schedule IN ('24X7', 'ON_CALL', 'SCHEDULED')
  ),
  notes TEXT,
  is_listed_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_profile_updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hospital_id, capability_id)
);

CREATE INDEX idx_hospital_capabilities_cap_hosp ON hospital_capabilities (capability_id, hospital_id)
  WHERE is_listed_active = TRUE;

CREATE TRIGGER trg_hospital_capabilities_updated_at
  BEFORE UPDATE ON hospital_capabilities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hospital_equipment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE CASCADE,
  equipment_code TEXT NOT NULL,
  equipment_name TEXT NOT NULL,
  category TEXT NOT NULL,
  declared_count INTEGER NOT NULL CHECK (declared_count >= 0),
  notes TEXT,
  is_listed_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_profile_updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hospital_id, equipment_code)
);

CREATE INDEX idx_hospital_equipment_active ON hospital_equipment (hospital_id)
  WHERE is_listed_active = TRUE;

CREATE TRIGGER trg_hospital_equipment_updated_at
  BEFORE UPDATE ON hospital_equipment
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hospital_specialists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE CASCADE,
  specialty_code TEXT NOT NULL,
  specialty_name TEXT NOT NULL,
  declared_count INTEGER NOT NULL CHECK (declared_count >= 0),
  on_call_policy TEXT NOT NULL CHECK (
    on_call_policy IN ('IN_HOUSE_24X7', 'ON_CALL', 'SCHEDULED', 'CONSULTANT')
  ),
  notes TEXT,
  is_listed_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_profile_updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hospital_id, specialty_code)
);

CREATE INDEX idx_hospital_specialists_active ON hospital_specialists (hospital_id)
  WHERE is_listed_active = TRUE;

CREATE TRIGGER trg_hospital_specialists_updated_at
  BEFORE UPDATE ON hospital_specialists
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
