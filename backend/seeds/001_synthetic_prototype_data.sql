-- 001_synthetic_prototype_data.sql
-- =============================================================================
-- CLEARLY LABELLED SYNTHETIC PROTOTYPE DATA ONLY.
-- - Contains ZERO real patient information, ZERO real emergency calls.
-- - All hospitals, ambulances, GPS tracks, incidents, verifications, referrals,
--   transfers, and road hazards are marked is_simulated = TRUE.
-- - Uses PostGIS ST_SetSRID(ST_MakePoint(LONGITUDE, LATITUDE), 4326)::geography.
-- - Synthetic user password hashes are non-login placeholders until auth module
--   provisions hashed passwords via Argon2id.
-- - Coordinates represent a synthetic Bengaluru-area demo grid.
-- =============================================================================

-- 1. Synthetic Hospitals (4 distinct capability profiles)
INSERT INTO hospitals (
  code, name, facility_type, address_line, city, state, postal_code,
  location, emergency_phone, trauma_level, is_24x7, is_active, is_simulated
)
VALUES
  (
    'SIM-HOSP-01', '[SIMULATED] Central City Trauma & Multi-Specialty Hospital',
    'TRAUMA_CENTER', '100 Demo Arterial Road', 'Bengaluru', 'Karnataka', '560001',
    ST_SetSRID(ST_MakePoint(77.5946, 12.9716), 4326)::geography,
    '+91-80-0000-0101', 'LEVEL_1', TRUE, TRUE, TRUE
  ),
  (
    'SIM-HOSP-02', '[SIMULATED] Northside Cardiac & Critical Care Institute',
    'SPECIALTY', '42 Demo Ring Road', 'Bengaluru', 'Karnataka', '560003',
    ST_SetSRID(ST_MakePoint(77.5800, 13.0100), 4326)::geography,
    '+91-80-0000-0102', 'LEVEL_2', TRUE, TRUE, TRUE
  ),
  (
    'SIM-HOSP-03', '[SIMULATED] Eastfield Community Clinic (Basic)',
    'PRIMARY', '15 Demo Feeder Street', 'Bengaluru', 'Karnataka', '560008',
    ST_SetSRID(ST_MakePoint(77.6150, 12.9750), 4326)::geography,
    '+91-80-0000-0103', 'BASIC', TRUE, TRUE, TRUE
  ),
  (
    'SIM-HOSP-04', '[SIMULATED] South Metro General & Neuro Hospital',
    'TERTIARY', '88 Demo South Avenue', 'Bengaluru', 'Karnataka', '560011',
    ST_SetSRID(ST_MakePoint(77.5850, 12.9300), 4326)::geography,
    '+91-80-0000-0104', 'LEVEL_1', TRUE, TRUE, TRUE
  ),
  (
    'SIM-HOSP-05', '[SIMULATED] Westside Pediatric & Burn Care Center',
    'SPECIALTY', '210 Demo West Corridor', 'Bengaluru', 'Karnataka', '560021',
    ST_SetSRID(ST_MakePoint(77.5450, 12.9850), 4326)::geography,
    '+91-80-0000-0105', 'LEVEL_2', TRUE, TRUE, TRUE
  ),
  (
    'SIM-HOSP-06', '[SIMULATED] Far East Stroke & Renal Institute',
    'SPECIALTY', '77 Demo Outer Loop', 'Bengaluru', 'Karnataka', '560066',
    ST_SetSRID(ST_MakePoint(77.7200, 12.9700), 4326)::geography,
    '+91-80-0000-0106', 'LEVEL_2', TRUE, TRUE, TRUE
  )
ON CONFLICT (code) DO NOTHING;

-- 2. Synthetic Users (non-login placeholder hash)
INSERT INTO users (email, password_hash, full_name, phone, hospital_id, is_active, must_change_password)
VALUES
  ('admin@demo.rescuechain.local', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$', 'Demo Admin', '+91-80-0000-1001', NULL, TRUE, TRUE),
  ('control@demo.rescuechain.local', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$', 'Demo Control Operator', '+91-80-0000-1002', NULL, TRUE, TRUE),
  ('coordinator@demo.rescuechain.local', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$', 'Demo Referral Coordinator', '+91-80-0000-1003', NULL, TRUE, TRUE),
  ('paramedic@demo.rescuechain.local', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$', 'Demo Paramedic', '+91-80-0000-1004', NULL, TRUE, TRUE),
  ('driver@demo.rescuechain.local', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$', 'Demo Ambulance Driver', '+91-80-0000-1005', NULL, TRUE, TRUE),
  (
    'hospital1@demo.rescuechain.local',
    '$SIMULATED_DISABLED_HASH_DO_NOT_USE$',
    'Demo Hospital 1 Desk',
    '+91-80-0000-1006',
    (SELECT id FROM hospitals WHERE code = 'SIM-HOSP-01'),
    TRUE,
    TRUE
  )
ON CONFLICT (email) DO NOTHING;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM (VALUES
  ('admin@demo.rescuechain.local', 'ADMIN'),
  ('control@demo.rescuechain.local', 'CONTROL_ROOM_OPERATOR'),
  ('coordinator@demo.rescuechain.local', 'EMERGENCY_COORDINATOR'),
  ('paramedic@demo.rescuechain.local', 'MEDICAL_STAFF'),
  ('driver@demo.rescuechain.local', 'AMBULANCE_DRIVER'),
  ('hospital1@demo.rescuechain.local', 'HOSPITAL_REPRESENTATIVE')
) AS m(email, role_code)
JOIN users u ON u.email = m.email
JOIN roles r ON r.code = m.role_code
ON CONFLICT (user_id, role_id) DO NOTHING;

-- 3. Hospital Contacts (Emergency Desk)
INSERT INTO hospital_contacts (hospital_id, contact_type, name, phone, available_hours, is_primary)
SELECT h.id, 'EMERGENCY_DESK', h.name || ' Emergency Desk', h.emergency_phone, '24x7', TRUE
FROM hospitals h
WHERE h.code LIKE 'SIM-HOSP-%'
  AND NOT EXISTS (
    SELECT 1 FROM hospital_contacts hc
    WHERE hc.hospital_id = h.id AND hc.contact_type = 'EMERGENCY_DESK'
  );

-- 4. Persistent Hospital Capabilities (NOT live operational readiness)
INSERT INTO hospital_capabilities (hospital_id, capability_id, capability_level, service_schedule, is_listed_active)
SELECT h.id, c.id, 'PRIMARY', '24X7', TRUE
FROM (VALUES
  ('SIM-HOSP-01', 'TRAUMA_OT'),
  ('SIM-HOSP-01', 'ORTHO_TRAUMA'),
  ('SIM-HOSP-01', 'CT_SCAN'),
  ('SIM-HOSP-01', 'ICU_VENTILATOR'),
  ('SIM-HOSP-01', 'BLOOD_BANK'),
  ('SIM-HOSP-02', 'CATH_LAB'),
  ('SIM-HOSP-02', 'CARDIAC_ICU'),
  ('SIM-HOSP-02', 'ICU_VENTILATOR'),
  ('SIM-HOSP-04', 'NEUROSURGERY'),
  ('SIM-HOSP-04', 'STROKE_THROMBOLYSIS'),
  ('SIM-HOSP-04', 'CT_SCAN'),
  ('SIM-HOSP-04', 'ICU_VENTILATOR'),
  ('SIM-HOSP-04', 'TRAUMA_OT'),
  ('SIM-HOSP-05', 'NICU'),
  ('SIM-HOSP-05', 'PICU'),
  ('SIM-HOSP-05', 'BURN_UNIT'),
  ('SIM-HOSP-05', 'ICU_VENTILATOR'),
  ('SIM-HOSP-06', 'STROKE_THROMBOLYSIS'),
  ('SIM-HOSP-06', 'CT_SCAN'),
  ('SIM-HOSP-06', 'DIALYSIS'),
  ('SIM-HOSP-06', 'ICU_VENTILATOR')
) AS m(hosp_code, cap_code)
JOIN hospitals h ON h.code = m.hosp_code
JOIN clinical_capabilities c ON c.code = m.cap_code
ON CONFLICT (hospital_id, capability_id) DO NOTHING;

-- 5. Declared Hospital Equipment (Directory metadata only)
INSERT INTO hospital_equipment (hospital_id, equipment_code, equipment_name, category, declared_count)
SELECT h.id, e.eq_code, e.eq_name, e.eq_cat, e.eq_count
FROM (VALUES
  ('SIM-HOSP-01', 'VENTILATOR', 'Mechanical Ventilator', 'CRITICAL_CARE', 12),
  ('SIM-HOSP-01', 'CT_64_SLICE', '64-Slice CT Scanner', 'DIAGNOSTIC', 1),
  ('SIM-HOSP-02', 'CATH_SUITE', 'Cardiac Cath Suite', 'CARDIAC', 2),
  ('SIM-HOSP-04', 'VENTILATOR', 'Mechanical Ventilator', 'CRITICAL_CARE', 10)
) AS e(hosp_code, eq_code, eq_name, eq_cat, eq_count)
JOIN hospitals h ON h.code = e.hosp_code
ON CONFLICT (hospital_id, equipment_code) DO NOTHING;

-- 6. Declared Hospital Specialists (Directory metadata only)
INSERT INTO hospital_specialists (hospital_id, specialty_code, specialty_name, declared_count, on_call_policy)
SELECT h.id, s.sp_code, s.sp_name, s.sp_count, s.policy
FROM (VALUES
  ('SIM-HOSP-01', 'TRAUMA_SURGEON', 'Trauma Surgeon', 4, 'IN_HOUSE_24X7'),
  ('SIM-HOSP-02', 'INTERVENTIONAL_CARDIOLOGIST', 'Interventional Cardiologist', 3, 'IN_HOUSE_24X7'),
  ('SIM-HOSP-04', 'NEUROSURGEON', 'Neurosurgeon', 2, 'ON_CALL')
) AS s(hosp_code, sp_code, sp_name, sp_count, policy)
JOIN hospitals h ON h.code = s.hosp_code
ON CONFLICT (hospital_id, specialty_code) DO NOTHING;

-- 7. Synthetic Ambulances
INSERT INTO ambulances (
  vehicle_number, call_sign, ambulance_type, home_station_name, home_location, status, is_active, is_simulated
)
VALUES
  (
    'SIM-KA-01-0001', 'SIM-AMB-01', 'ALS', '[SIMULATED] Central Station',
    ST_SetSRID(ST_MakePoint(77.6000, 12.9700), 4326)::geography,
    'AVAILABLE', TRUE, TRUE
  ),
  (
    'SIM-KA-01-0002', 'SIM-AMB-02', 'MICU', '[SIMULATED] North Station',
    ST_SetSRID(ST_MakePoint(77.5850, 13.0050), 4326)::geography,
    'AVAILABLE', TRUE, TRUE
  )
ON CONFLICT (vehicle_number) DO NOTHING;

-- 8. Current Ambulance GPS Snapshots (clearly labelled SIMULATED_GPS)
INSERT INTO ambulance_current_locations (
  ambulance_id, location, accuracy_meters, speed_kmh, heading_degrees, source, is_simulated, recorded_at
)
SELECT a.id, a.home_location, 8.5, 0, 0, 'SIMULATED_GPS', TRUE, NOW()
FROM ambulances a
WHERE a.call_sign IN ('SIM-AMB-01', 'SIM-AMB-02')
  AND a.home_location IS NOT NULL
ON CONFLICT (ambulance_id) DO NOTHING;

-- 9. Synthetic Road Hazard (spatial disruption demo)
INSERT INTO road_hazards (
  hazard_code, hazard_type, severity, status, title, description,
  location, affected_radius_meters, road_name, reported_by, is_simulated
)
SELECT
  'SIM-HZD-001',
  'ACCIDENT_CONGESTION',
  'HIGH',
  'ACTIVE',
  '[SIMULATED] Demo Junction Congestion',
  'Synthetic prototype road hazard for spatial map testing.',
  ST_SetSRID(ST_MakePoint(77.6050, 12.9730), 4326)::geography,
  250,
  'Demo Arterial Road',
  u.id,
  TRUE
FROM users u
WHERE u.email = 'control@demo.rescuechain.local'
ON CONFLICT (hazard_code) DO NOTHING;
