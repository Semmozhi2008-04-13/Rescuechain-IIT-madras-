-- 011_reference_data_and_immutability_triggers.up.sql
-- Inserts canonical reference data (NO patient data, NO fake incidents) and attaches append-only triggers.

-- Canonical RBAC roles
INSERT INTO roles (code, name, description, is_system_role, can_author_clinical_requirements)
VALUES
  ('ADMIN', 'System Administrator', 'Manages users, roles, hospital directory, system configuration, and audit inspection.', TRUE, FALSE),
  ('CONTROL_ROOM_OPERATOR', 'Control Room Operator', 'Creates and monitors incidents, manages ambulance assignments, and oversees live operations.', TRUE, FALSE),
  ('EMERGENCY_COORDINATOR', 'Emergency Coordinator', 'Performs hospital discovery, road ETA comparison, phone readiness verification, referrals, and destination coordination.', TRUE, FALSE),
  ('MEDICAL_STAFF', 'Medical Staff', 'Authorised medical personnel who submit clinical requirements, GPS updates, and transport milestones for assigned incidents.', TRUE, TRUE),
  ('AMBULANCE_DRIVER', 'Ambulance Driver', 'Operates ambulance navigation, GPS tracking, and arrival milestones without clinical requirement authoring rights.', TRUE, FALSE),
  ('HOSPITAL_REPRESENTATIVE', 'Hospital Representative', 'Manages own hospital directory profile/capabilities and responds to incoming referrals.', TRUE, FALSE)
ON CONFLICT (code) DO NOTHING;

-- Canonical clinical categories
INSERT INTO clinical_categories (code, name, description, sort_order)
VALUES
  ('TRAUMA', 'Trauma & Emergency Surgery', 'Polytrauma, burns, and acute surgical intervention capabilities.', 10),
  ('CARDIAC', 'Cardiac Care', 'Acute coronary syndrome, interventional cardiology, and cardiac resuscitation.', 20),
  ('NEURO', 'Neurology & Neurosurgery', 'Stroke, intracranial haemorrhage, and neuro-trauma management.', 30),
  ('ICU', 'Critical Care / ICU', 'Intensive care beds, mechanical ventilation, and advanced monitoring.', 40),
  ('DIAGNOSTIC', 'Diagnostics & Imaging', 'Emergency CT, MRI, ultrasound, and laboratory diagnostics.', 50),
  ('BLOOD_BANK', 'Blood Bank & Transfusion', '24x7 blood component storage and cross-matching.', 60),
  ('PEDIATRIC', 'Pediatric & Neonatal', 'NICU, PICU, and specialised pediatric emergency care.', 70),
  ('OBSTETRIC', 'Obstetric Emergency', 'Emergency obstetric and high-risk maternity care.', 80),
  ('RESPIRATORY', 'Respiratory & Pulmonology', 'Airway, ventilation, and acute respiratory failure management.', 90),
  ('BURN', 'Burn Care', 'Dedicated burn ICU and specialised wound management.', 100),
  ('TOXICOLOGY', 'Toxicology & Dialysis', 'Poisoning management and emergency renal replacement therapy.', 110)
ON CONFLICT (code) DO NOTHING;

-- Canonical clinical capabilities
INSERT INTO clinical_capabilities (category_id, code, name, description)
SELECT cc.id, v.code, v.name, v.description
FROM (
  VALUES
    ('TRAUMA', 'TRAUMA_OT', 'Emergency Trauma Operating Theatre', '24x7 emergency surgical theatre for acute trauma.'),
    ('TRAUMA', 'ORTHO_TRAUMA', 'Orthopaedic Trauma Care', 'Acute fracture stabilisation and orthopaedic surgery.'),
    ('CARDIAC', 'CATH_LAB', 'Cardiac Catheterisation Lab', 'Emergency PCI and interventional cardiology.'),
    ('CARDIAC', 'CARDIAC_ICU', 'Cardiac Intensive Care Unit', 'Dedicated acute coronary/cardiac monitoring ICU.'),
    ('NEURO', 'NEUROSURGERY', 'Emergency Neurosurgery', 'Acute cranial and spinal neurosurgical capability.'),
    ('NEURO', 'STROKE_THROMBOLYSIS', 'Acute Stroke Thrombolysis', 'Rapid stroke protocol with thrombolysis capability.'),
    ('ICU', 'ICU_VENTILATOR', 'ICU with Mechanical Ventilator', 'Adult intensive care unit with invasive ventilation.'),
    ('DIAGNOSTIC', 'CT_SCAN', 'Emergency CT Scan', '24x7 emergency computed tomography imaging.'),
    ('DIAGNOSTIC', 'MRI_SCAN', 'Emergency MRI Scan', 'Magnetic resonance imaging for acute diagnostics.'),
    ('BLOOD_BANK', 'BLOOD_BANK', '24x7 Blood Bank', 'Emergency blood typing, storage, and transfusion support.'),
    ('PEDIATRIC', 'NICU', 'Neonatal Intensive Care Unit', 'Specialised intensive care for newborns.'),
    ('PEDIATRIC', 'PICU', 'Pediatric Intensive Care Unit', 'Specialised intensive care for children.'),
    ('OBSTETRIC', 'EMERG_OBSTETRIC', 'Emergency Obstetric Care', 'Emergency delivery and obstetric surgical capability.'),
    ('BURN', 'BURN_UNIT', 'Dedicated Burn Unit', 'Specialised burn stabilisation and isolation care.'),
    ('TOXICOLOGY', 'DIALYSIS', 'Emergency Haemodialysis', 'Acute renal replacement and toxicology dialysis.')
) AS v(cat_code, code, name, description)
JOIN clinical_categories cc ON cc.code = v.cat_code
ON CONFLICT (code) DO NOTHING;

-- Default system configuration values
INSERT INTO system_configurations (key, value_json, value_type, description, is_sensitive)
VALUES
  ('default_search_radius_km', '25'::jsonb, 'NUMBER', 'Default spatial search radius in km for nearby hospital discovery.', FALSE),
  ('max_search_radius_km', '200'::jsonb, 'NUMBER', 'Maximum allowed spatial search radius in km.', FALSE),
  ('readiness_ttl_minutes', '15'::jsonb, 'NUMBER', 'Minutes before a hospital readiness verification is treated as STALE.', FALSE),
  ('route_cache_ttl_seconds', '120'::jsonb, 'NUMBER', 'Seconds to reuse persisted OSRM road ETA snapshots.', FALSE),
  ('osrm_timeout_ms', '5000'::jsonb, 'NUMBER', 'HTTP timeout in milliseconds for OSRM routing calls.', FALSE),
  ('allow_simulated_responses', 'true'::jsonb, 'BOOLEAN', 'Allows clearly labelled simulated hospital/GPS entries in prototype mode.', FALSE)
ON CONFLICT (key) DO NOTHING;

-- Enforce append-only immutability at the database layer on historical/audit tables.
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

CREATE TRIGGER trg_incident_status_history_immutable
  BEFORE UPDATE OR DELETE ON incident_status_history
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

CREATE TRIGGER trg_ambulance_location_history_immutable
  BEFORE UPDATE OR DELETE ON ambulance_location_history
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

CREATE TRIGGER trg_verifications_immutable
  BEFORE UPDATE OR DELETE ON hospital_readiness_verifications
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();

CREATE TRIGGER trg_referral_events_immutable
  BEFORE UPDATE OR DELETE ON referral_events
  FOR EACH ROW EXECUTE FUNCTION prevent_modification();
