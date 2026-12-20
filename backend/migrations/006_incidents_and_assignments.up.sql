-- 006_incidents_and_assignments.up.sql
-- Emergency incidents, status history, ambulance assignments, and append-only GPS history.
-- Note: selected_referral_id FK is added in migration 009 after referrals table is created.

CREATE TABLE incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_code TEXT NOT NULL UNIQUE,
  incident_type TEXT NOT NULL,
  severity_level TEXT NOT NULL CHECK (severity_level IN ('CRITICAL', 'HIGH', 'MODERATE', 'LOW')),
  status TEXT NOT NULL DEFAULT 'REPORTED' CHECK (
    status IN (
      'REPORTED',
      'AMBULANCE_ASSIGNED',
      'EN_ROUTE_TO_SCENE',
      'ON_SCENE',
      'COORDINATING_DESTINATION',
      'DESTINATION_SELECTED',
      'EN_ROUTE_TO_HOSPITAL',
      'ARRIVED_AT_HOSPITAL',
      'HANDOVER_COMPLETE',
      'CLOSED',
      'CANCELLED'
    )
  ),
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  address_summary TEXT NOT NULL,
  landmark TEXT,
  caller_summary TEXT,
  patient_count INTEGER NOT NULL DEFAULT 1 CHECK (patient_count >= 1),
  patient_age_group TEXT CHECK (
    patient_age_group IS NULL OR
    patient_age_group IN ('NEONATE', 'INFANT', 'PEDIATRIC', 'ADULT', 'ELDERLY', 'UNKNOWN')
  ),
  patient_sex_code TEXT CHECK (
    patient_sex_code IS NULL OR patient_sex_code IN ('F', 'M', 'O', 'UNKNOWN')
  ),
  selected_hospital_id UUID REFERENCES hospitals (id) ON DELETE RESTRICT,
  selected_referral_id UUID,
  destination_selected_by UUID REFERENCES users (id) ON DELETE RESTRICT,
  destination_selected_at TIMESTAMPTZ,
  destination_selection_rationale TEXT,
  created_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at TIMESTAMPTZ,
  cancelled_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    status <> 'CANCELLED' OR
    (cancelled_reason IS NOT NULL AND LENGTH(TRIM(cancelled_reason)) > 0)
  ),
  CHECK (
    selected_hospital_id IS NULL OR
    (destination_selected_by IS NOT NULL AND destination_selected_at IS NOT NULL)
  )
);

CREATE INDEX idx_incidents_location_gist ON incidents USING GIST (location);
CREATE INDEX idx_incidents_status_severity_created ON incidents (status, severity_level, created_at DESC);
CREATE INDEX idx_incidents_selected_hospital ON incidents (selected_hospital_id)
  WHERE selected_hospital_id IS NOT NULL;
CREATE INDEX idx_incidents_created_at ON incidents (created_at DESC);

CREATE TRIGGER trg_incidents_updated_at
  BEFORE UPDATE ON incidents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE incident_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_incident_status_history_incident ON incident_status_history (incident_id, changed_at DESC);

CREATE TABLE ambulance_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  ambulance_id UUID NOT NULL REFERENCES ambulances (id) ON DELETE RESTRICT,
  is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (
    status IN (
      'ASSIGNED',
      'ACCEPTED',
      'EN_ROUTE_TO_SCENE',
      'ON_SCENE',
      'TRANSPORTING',
      'ARRIVED_AT_HOSPITAL',
      'HANDOVER_COMPLETE',
      'COMPLETED',
      'REASSIGNED',
      'CANCELLED'
    )
  ),
  assigned_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  en_route_to_scene_at TIMESTAMPTZ,
  on_scene_at TIMESTAMPTZ,
  transporting_at TIMESTAMPTZ,
  arrived_at_hospital_at TIMESTAMPTZ,
  handover_completed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uq_active_assignment_per_ambulance
  ON ambulance_assignments (ambulance_id)
  WHERE status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED');

CREATE UNIQUE INDEX uq_active_primary_assignment_per_incident
  ON ambulance_assignments (incident_id)
  WHERE is_primary = TRUE AND status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED');

CREATE INDEX idx_ambulance_assignments_incident ON ambulance_assignments (incident_id, assigned_at DESC);
CREATE INDEX idx_ambulance_assignments_ambulance_status ON ambulance_assignments (ambulance_id, status);

CREATE TRIGGER trg_ambulance_assignments_updated_at
  BEFORE UPDATE ON ambulance_assignments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ambulance_location_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ambulance_id UUID NOT NULL REFERENCES ambulances (id) ON DELETE RESTRICT,
  incident_id UUID REFERENCES incidents (id) ON DELETE RESTRICT,
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  accuracy_meters NUMERIC(8, 2) CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0),
  speed_kmh NUMERIC(6, 2) CHECK (speed_kmh IS NULL OR speed_kmh >= 0),
  heading_degrees NUMERIC(5, 2) CHECK (
    heading_degrees IS NULL OR (heading_degrees >= 0 AND heading_degrees < 360)
  ),
  source TEXT NOT NULL CHECK (source IN ('BROWSER_GPS', 'DEVICE_GPS', 'SIMULATED_GPS')),
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  CHECK (source <> 'SIMULATED_GPS' OR is_simulated = TRUE)
);

CREATE INDEX idx_amb_loc_history_amb_time ON ambulance_location_history (ambulance_id, recorded_at DESC);
CREATE INDEX idx_amb_loc_history_incident_time ON ambulance_location_history (incident_id, recorded_at DESC)
  WHERE incident_id IS NOT NULL;
CREATE INDEX idx_amb_loc_history_location_gist ON ambulance_location_history USING GIST (location);
