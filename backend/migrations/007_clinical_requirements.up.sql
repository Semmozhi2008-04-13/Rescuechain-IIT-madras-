-- 007_clinical_requirements.up.sql
-- Versioned append-only clinical requirements authored strictly by authorised medical staff.

CREATE TABLE incident_clinical_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  authored_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  author_role_code TEXT NOT NULL,
  consciousness_level TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (
    consciousness_level IN ('ALERT', 'VERBAL', 'PAIN', 'UNRESPONSIVE', 'UNKNOWN')
  ),
  airway_concern BOOLEAN NOT NULL DEFAULT FALSE,
  oxygen_required BOOLEAN NOT NULL DEFAULT FALSE,
  ventilator_likely_needed BOOLEAN NOT NULL DEFAULT FALSE,
  stabilization_notes TEXT,
  clinical_summary TEXT,
  supersedes_id UUID REFERENCES incident_clinical_requirements (id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (incident_id, version_number)
);

CREATE UNIQUE INDEX uq_current_clinical_req_per_incident
  ON incident_clinical_requirements (incident_id)
  WHERE is_current = TRUE;

CREATE INDEX idx_clinical_req_incident_created
  ON incident_clinical_requirements (incident_id, created_at DESC);

CREATE TABLE incident_required_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinical_requirement_id UUID NOT NULL REFERENCES incident_clinical_requirements (id) ON DELETE CASCADE,
  capability_id UUID NOT NULL REFERENCES clinical_capabilities (id) ON DELETE RESTRICT,
  priority TEXT NOT NULL CHECK (priority IN ('MANDATORY', 'PREFERRED')),
  notes TEXT,
  UNIQUE (clinical_requirement_id, capability_id)
);

CREATE INDEX idx_incident_req_cap_capability ON incident_required_capabilities (capability_id);
