-- 009_referrals_and_cross_fks.up.sql
-- Referrals, append-only referral status history, and circular FK on incidents.selected_referral_id.

CREATE TABLE referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_code TEXT NOT NULL UNIQUE,
  incident_id UUID NOT NULL REFERENCES incidents (id) ON DELETE RESTRICT,
  hospital_id UUID NOT NULL REFERENCES hospitals (id) ON DELETE RESTRICT,
  clinical_requirement_id UUID REFERENCES incident_clinical_requirements (id) ON DELETE RESTRICT,
  verification_id UUID REFERENCES hospital_readiness_verifications (id) ON DELETE RESTRICT,
  route_estimate_id UUID REFERENCES hospital_route_estimates (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'SENT',
      'VIEWED',
      'ACCEPTED',
      'CONDITIONALLY_ACCEPTED',
      'REJECTED',
      'EXPIRED',
      'SELECTED_AS_DESTINATION',
      'PATIENT_EN_ROUTE',
      'ARRIVED',
      'HANDOVER_COMPLETED',
      'CANCELLED',
      'WITHDRAWN'
    )
  ),
  is_simulated_hospital_response BOOLEAN NOT NULL DEFAULT FALSE,
  initiated_by UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  destination_selected_by UUID REFERENCES users (id) ON DELETE RESTRICT,
  destination_selected_at TIMESTAMPTZ,
  eta_minutes_at_creation INTEGER CHECK (
    eta_minutes_at_creation IS NULL OR eta_minutes_at_creation >= 0
  ),
  hospital_response_notes TEXT,
  rejection_reason TEXT,
  cancellation_reason TEXT,
  expires_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    status <> 'SELECTED_AS_DESTINATION' OR
    (destination_selected_by IS NOT NULL AND destination_selected_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_active_referral_incident_hospital
  ON referrals (incident_id, hospital_id)
  WHERE status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN');

CREATE UNIQUE INDEX uq_selected_destination_referral_per_incident
  ON referrals (incident_id)
  WHERE status IN ('SELECTED_AS_DESTINATION', 'PATIENT_EN_ROUTE', 'ARRIVED', 'HANDOVER_COMPLETED');

CREATE INDEX idx_referrals_hospital_queue ON referrals (hospital_id, status, created_at DESC);
CREATE INDEX idx_referrals_incident_status ON referrals (incident_id, status);

CREATE TRIGGER trg_referrals_updated_at
  BEFORE UPDATE ON referrals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE referral_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id UUID NOT NULL REFERENCES referrals (id) ON DELETE RESTRICT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  actor_type TEXT NOT NULL CHECK (
    actor_type IN ('COORDINATOR', 'CONTROL_ROOM', 'HOSPITAL_STAFF', 'SYSTEM', 'SIMULATED_HOSPITAL')
  ),
  notes TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (actor_type <> 'SIMULATED_HOSPITAL' OR is_simulated = TRUE)
);

CREATE INDEX idx_referral_events_referral_time ON referral_events (referral_id, occurred_at ASC);

-- Resolve circular FK from incidents -> referrals.
ALTER TABLE incidents
  ADD CONSTRAINT fk_incidents_selected_referral
  FOREIGN KEY (selected_referral_id)
  REFERENCES referrals (id)
  ON DELETE RESTRICT;
