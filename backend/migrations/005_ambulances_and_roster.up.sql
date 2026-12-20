-- 005_ambulances_and_roster.up.sql
-- Ambulance fleet, active crew roster, and hot current GPS location snapshot.

CREATE TABLE ambulances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_number TEXT NOT NULL UNIQUE,
  call_sign TEXT NOT NULL UNIQUE,
  ambulance_type TEXT NOT NULL CHECK (
    ambulance_type IN ('BLS', 'ALS', 'MICU', 'NEONATAL', 'PATIENT_TRANSPORT')
  ),
  home_station_name TEXT NOT NULL,
  home_location GEOGRAPHY(POINT, 4326),
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (
    status IN (
      'AVAILABLE',
      'ASSIGNED',
      'EN_ROUTE_TO_SCENE',
      'ON_SCENE',
      'EN_ROUTE_TO_HOSPITAL',
      'AT_HOSPITAL',
      'OUT_OF_SERVICE'
    )
  ),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ambulances_active_status ON ambulances (status) WHERE is_active = TRUE;
CREATE INDEX idx_ambulances_home_location_gist ON ambulances USING GIST (home_location)
  WHERE home_location IS NOT NULL;

CREATE TRIGGER trg_ambulances_updated_at
  BEFORE UPDATE ON ambulances
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ambulance_crew_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ambulance_id UUID NOT NULL REFERENCES ambulances (id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  crew_role TEXT NOT NULL CHECK (crew_role IN ('MEDICAL_STAFF', 'DRIVER')),
  shift_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  shift_end TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by UUID REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (shift_end IS NULL OR shift_end >= shift_start)
);

CREATE UNIQUE INDEX uq_active_crew_per_user ON ambulance_crew_assignments (user_id)
  WHERE is_active = TRUE;
CREATE INDEX idx_ambulance_crew_active_amb ON ambulance_crew_assignments (ambulance_id)
  WHERE is_active = TRUE;

CREATE TABLE ambulance_current_locations (
  ambulance_id UUID PRIMARY KEY REFERENCES ambulances (id) ON DELETE CASCADE,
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
  updated_by_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  CHECK (source <> 'SIMULATED_GPS' OR is_simulated = TRUE)
);

CREATE INDEX idx_ambulance_current_locations_gist ON ambulance_current_locations USING GIST (location);
CREATE INDEX idx_ambulance_current_locations_recorded_at ON ambulance_current_locations (recorded_at DESC);
