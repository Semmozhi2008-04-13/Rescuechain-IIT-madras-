-- 011_reference_data_and_immutability_triggers.down.sql
DROP TRIGGER IF EXISTS trg_referral_events_immutable ON referral_events;
DROP TRIGGER IF EXISTS trg_verifications_immutable ON hospital_readiness_verifications;
DROP TRIGGER IF EXISTS trg_ambulance_location_history_immutable ON ambulance_location_history;
DROP TRIGGER IF EXISTS trg_incident_status_history_immutable ON incident_status_history;
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;

DELETE FROM system_configurations
WHERE key IN (
  'default_search_radius_km',
  'max_search_radius_km',
  'readiness_ttl_minutes',
  'route_cache_ttl_seconds',
  'osrm_timeout_ms',
  'allow_simulated_responses'
);

DELETE FROM clinical_capabilities
WHERE code IN (
  'TRAUMA_OT', 'ORTHO_TRAUMA', 'CATH_LAB', 'CARDIAC_ICU',
  'NEUROSURGERY', 'STROKE_THROMBOLYSIS', 'ICU_VENTILATOR',
  'CT_SCAN', 'MRI_SCAN', 'BLOOD_BANK', 'NICU', 'PICU',
  'EMERG_OBSTETRIC', 'BURN_UNIT', 'DIALYSIS'
);

DELETE FROM clinical_categories
WHERE code IN (
  'TRAUMA', 'CARDIAC', 'NEURO', 'ICU', 'DIAGNOSTIC',
  'BLOOD_BANK', 'PEDIATRIC', 'OBSTETRIC', 'RESPIRATORY', 'BURN', 'TOXICOLOGY'
);

DELETE FROM roles
WHERE code IN (
  'ADMIN', 'CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR',
  'MEDICAL_STAFF', 'AMBULANCE_DRIVER', 'HOSPITAL_REPRESENTATIVE'
);
