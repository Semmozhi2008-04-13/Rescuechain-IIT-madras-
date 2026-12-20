-- 010_transfers_and_road_hazards.up.sql
-- Domain 18 (transfer_records) and Domain 19 (road_hazards) — explicit ERD v1.1 additions.

CREATE TABLE transfer_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_code TEXT NOT NULL UNIQUE,
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  referral_id UUID NOT NULL REFERENCES referrals (id) ON DELETE RESTRICT,
  ambulance_id UUID REFERENCES ambulances (id) ON DELETE RESTRICT,
  from_hospital_id UUID REFERENCES hospitals (id) ON DELETE RESTRICT,
  to_hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE RESTRICT,
  transfer_type TEXT NOT NULL CHECK (transfer_type IN ('PRIMARY_TRANSPORT', 'INTER_HOSPITAL')),
  status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (
    status IN (
      'PLANNED',
      'IN_TRANSIT',
      'ARRIVED',
      'HANDOVER_IN_PROGRESS',
      'COMPLETED',
      'ABORTED',
      'DIVERTED'
    )
  ),
  initiated_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  handover_acknowledged_by UUID REFERENCES users (id) ON DELETE RESTRICT,
  departed_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  handover_completed_at TIMESTAMPTZ,
  aborted_reason TEXT,
  handover_notes TEXT,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (transfer_type <> 'INTER_HOSPITAL' OR from_hospital_id IS NOT NULL),
  CHECK (from_hospital_id IS NULL OR from_hospital_id <> to_hospital_id),
  CHECK (arrived_at IS NULL OR departed_at IS NULL OR arrived_at >= departed_at),
  CHECK (
    handover_completed_at IS NULL OR arrived_at IS NULL OR handover_completed_at >= arrived_at
  ),
  CHECK (
    status NOT IN ('ABORTED', 'DIVERTED') OR
    (aborted_reason IS NOT NULL AND LENGTH(TRIM(aborted_reason)) > 0)
  )
);

CREATE INDEX idx_transfer_records_incident ON transfer_records (incident_id, created_at DESC);
CREATE INDEX idx_transfer_records_referral ON transfer_records (referral_id);
CREATE INDEX idx_transfer_records_to_hospital_status ON transfer_records (to_hospital_id, status);

CREATE TRIGGER trg_transfer_records_updated_at
  BEFORE UPDATE ON transfer_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE road_hazards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hazard_code TEXT NOT NULL UNIQUE,
  hazard_type TEXT NOT NULL CHECK (
    hazard_type IN (
      'FLOODING',
      'ROAD_CLOSURE',
      'ACCIDENT_CONGESTION',
      'CONSTRUCTION',
      'LANDSLIDE',
      'BRIDGE_DAMAGE',
      'DEMONSTRATION',
      'OTHER'
    )
  ),
  severity TEXT NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MODERATE', 'LOW')),
  status TEXT NOT NULL DEFAULT 'REPORTED' CHECK (
    status IN ('REPORTED', 'ACTIVE', 'RESOLVED', 'EXPIRED', 'FALSE_REPORT')
  ),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  affected_radius_meters INTEGER NOT NULL DEFAULT 100 CHECK (
    affected_radius_meters >= 0 AND affected_radius_meters <= 50000
  ),
  road_name TEXT,
  reported_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  verified_by UUID REFERENCES users (id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_road_hazards_location_gist ON road_hazards USING GIST (location);
CREATE INDEX idx_road_hazards_active_severity ON road_hazards (status, severity)
  WHERE status IN ('REPORTED', 'ACTIVE');
CREATE INDEX idx_road_hazards_expires_at ON road_hazards (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE TRIGGER trg_road_hazards_updated_at
  BEFORE UPDATE ON road_hazards
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
