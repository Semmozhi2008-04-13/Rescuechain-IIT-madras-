-- 008_routing_verifications_recommendations.up.sql
-- Persisted OSRM route snapshots, incident-specific readiness verifications, checklists, and recommendation evidence.

CREATE TABLE hospital_route_estimates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE RESTRICT,
  origin_type TEXT NOT NULL CHECK (origin_type IN ('INCIDENT_SCENE', 'AMBULANCE_CURRENT')),
  origin_location GEOGRAPHY(POINT, 4326) NOT NULL,
  origin_ambulance_id UUID REFERENCES ambulances (id) ON DELETE SET NULL,
  straight_line_distance_m NUMERIC(10, 2) NOT NULL CHECK (straight_line_distance_m >= 0),
  road_distance_m NUMERIC(10, 2) CHECK (road_distance_m IS NULL OR road_distance_m >= 0),
  road_duration_seconds INTEGER CHECK (road_duration_seconds IS NULL OR road_duration_seconds >= 0),
  route_provider TEXT NOT NULL CHECK (route_provider IN ('OSRM', 'HAVERSINE_FALLBACK_ESTIMATE')),
  is_fallback_estimate BOOLEAN NOT NULL DEFAULT FALSE,
  route_geometry_geojson JSONB,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  CHECK (route_provider <> 'HAVERSINE_FALLBACK_ESTIMATE' OR is_fallback_estimate = TRUE)
);

CREATE INDEX idx_route_estimates_lookup
  ON hospital_route_estimates (incident_id, hospital_id, calculated_at DESC);
CREATE INDEX idx_route_estimates_origin_gist
  ON hospital_route_estimates USING GIST (origin_location);

CREATE TABLE hospital_readiness_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE RESTRICT,
  verified_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  contact_id UUID REFERENCES hospital_contacts (id) ON DELETE SET NULL,
  contact_person_name TEXT,
  contact_phone_used TEXT,
  source_type TEXT NOT NULL CHECK (
    source_type IN ('PHONE_VERIFICATION', 'HOSPITAL_PORTAL', 'SIMULATED_RESPONSE')
  ),
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  response_status TEXT NOT NULL CHECK (
    response_status IN (
      'CONFIRMED_READY',
      'CONDITIONALLY_READY',
      'NOT_READY',
      'UNREACHABLE',
      'PENDING_CALLBACK'
    )
  ),
  estimated_acceptance_window_min INTEGER CHECK (
    estimated_acceptance_window_min IS NULL OR estimated_acceptance_window_min >= 0
  ),
  contact_notes TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (source_type <> 'SIMULATED_RESPONSE' OR is_simulated = TRUE)
);

CREATE INDEX idx_verifications_incident_hospital_time
  ON hospital_readiness_verifications (incident_id, hospital_id, verified_at DESC);
CREATE INDEX idx_verifications_hospital_time
  ON hospital_readiness_verifications (hospital_id, verified_at DESC);

CREATE TABLE hospital_verification_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_id UUID NOT NULL REFERENCES hospital_readiness_verifications (id) ON DELETE CASCADE,
  item_code TEXT NOT NULL CHECK (
    item_code IN (
      'BED_AVAILABLE',
      'REQUIRED_CAPABILITY_ACTIVE',
      'SPECIALIST_AVAILABLE',
      'EQUIPMENT_OPERATIONAL',
      'ACCEPTING_AMBULANCE',
      'BLOOD_AVAILABLE',
      'OTHER'
    )
  ),
  capability_id UUID REFERENCES clinical_capabilities (id) ON DELETE RESTRICT,
  result TEXT NOT NULL CHECK (result IN ('YES', 'NO', 'UNCERTAIN', 'NOT_APPLICABLE')),
  detail_notes TEXT
);

CREATE INDEX idx_verification_checklist_verification
  ON hospital_verification_checklist_items (verification_id);

CREATE TABLE recommendation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  clinical_requirement_id UUID REFERENCES incident_clinical_requirements (id) ON DELETE RESTRICT,
  search_radius_meters INTEGER NOT NULL CHECK (
    search_radius_meters > 0 AND search_radius_meters <= 200000
  ),
  origin_type TEXT NOT NULL CHECK (origin_type IN ('INCIDENT_SCENE', 'AMBULANCE_CURRENT')),
  triggered_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  algorithm_version TEXT NOT NULL DEFAULT 'filter-first-rank-second-v1',
  readiness_ttl_minutes INTEGER NOT NULL CHECK (readiness_ttl_minutes > 0),
  osrm_available BOOLEAN NOT NULL,
  candidate_count INTEGER NOT NULL CHECK (candidate_count >= 0),
  eligible_count INTEGER NOT NULL CHECK (eligible_count >= 0),
  verified_ready_count INTEGER NOT NULL CHECK (verified_ready_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_recommendation_runs_incident
  ON recommendation_runs (incident_id, created_at DESC);

CREATE TABLE recommendation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recommendation_run_id UUID NOT NULL REFERENCES recommendation_runs (id) ON DELETE CASCADE,
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE RESTRICT,
  eligibility_status TEXT NOT NULL CHECK (
    eligibility_status IN (
      'ELIGIBLE',
      'EXCLUDED_MISSING_CAPABILITY',
      'EXCLUDED_OUT_OF_RADIUS',
      'EXCLUDED_INACTIVE'
    )
  ),
  evidence_tier INTEGER CHECK (evidence_tier IS NULL OR evidence_tier BETWEEN 1 AND 4),
  rank_position INTEGER CHECK (rank_position IS NULL OR rank_position >= 1),
  mandatory_matched_count INTEGER NOT NULL DEFAULT 0 CHECK (mandatory_matched_count >= 0),
  mandatory_total_count INTEGER NOT NULL DEFAULT 0 CHECK (mandatory_total_count >= 0),
  preferred_matched_count INTEGER NOT NULL DEFAULT 0 CHECK (preferred_matched_count >= 0),
  missing_capability_ids UUID[] NOT NULL DEFAULT '{}',
  straight_line_distance_m NUMERIC(10, 2) NOT NULL CHECK (straight_line_distance_m >= 0),
  route_estimate_id UUID REFERENCES hospital_route_estimates (id) ON DELETE RESTRICT,
  latest_verification_id UUID REFERENCES hospital_readiness_verifications (id) ON DELETE RESTRICT,
  verification_freshness TEXT NOT NULL CHECK (verification_freshness IN ('FRESH', 'STALE', 'NONE')),
  verification_response_status TEXT,
  exclusion_reason TEXT,
  evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  disclaimer TEXT NOT NULL,
  UNIQUE (recommendation_run_id, hospital_id)
);

CREATE INDEX idx_recommendation_items_ranked
  ON recommendation_items (recommendation_run_id, rank_position)
  WHERE rank_position IS NOT NULL;
