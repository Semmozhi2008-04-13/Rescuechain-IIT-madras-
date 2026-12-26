import { getEnv } from '../config/env';
import { createDbPool, withTransaction } from './pool';

interface DemoHospitalSeed {
  code: string;
  name: string;
  facilityType:
    | 'TERTIARY'
    | 'SECONDARY'
    | 'PRIMARY'
    | 'SPECIALTY'
    | 'TRAUMA_CENTER'
    | 'CLINIC';
  addressLine: string;
  lat: number;
  lng: number;
  phone: string;
  traumaLevel: 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3' | 'BASIC' | 'NONE';
  capabilities: Array<{ code: string; level: 'PRIMARY' | 'SECONDARY' | 'LIMITED'; schedule: '24X7' | 'ON_CALL' }>;
  equipment: Array<{ code: string; name: string; category: string; count: number }>;
  specialists: Array<{ code: string; name: string; count: number; policy: 'IN_HOUSE_24X7' | 'ON_CALL_24X7' }>;
}

const CHENNAI_HOSPITALS: DemoHospitalSeed[] = [
  {
    code: 'DEMO-CHN-H01',
    name: 'Apollo Greams Demo Trauma Center',
    facilityType: 'TRAUMA_CENTER',
    addressLine: 'Greams Road, Thousand Lights, Chennai',
    lat: 13.0604,
    lng: 80.2512,
    phone: '+91-44-0000-0101',
    traumaLevel: 'LEVEL_1',
    capabilities: [
      { code: 'TRAUMA_OT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'MRI_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'NEUROSURGERY', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ORTHO_TRAUMA', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CATH_LAB', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CARDIAC_ICU', level: 'PRIMARY', schedule: '24X7' },
    ],
    equipment: [
      { code: 'VENTILATOR', name: 'ICU Ventilator', category: 'CRITICAL_CARE', count: 14 },
      { code: 'CT_SCANNER', name: 'Multi-slice CT Scanner', category: 'IMAGING', count: 2 },
    ],
    specialists: [
      { code: 'NEUROSURGEON', name: 'Neurosurgeon', count: 3, policy: 'IN_HOUSE_24X7' },
      { code: 'ORTHO_SURGEON', name: 'Orthopaedic Trauma Surgeon', count: 4, policy: 'IN_HOUSE_24X7' },
    ],
  },
  {
    code: 'DEMO-CHN-H02',
    name: 'MIOT Manapakkam Demo Medical Centre',
    facilityType: 'TERTIARY',
    addressLine: 'Mount Poonamallee Rd, Manapakkam, Chennai',
    lat: 13.0211,
    lng: 80.1846,
    phone: '+91-44-0000-0102',
    traumaLevel: 'LEVEL_1',
    capabilities: [
      { code: 'TRAUMA_OT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ORTHO_TRAUMA', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'PRIMARY', schedule: '24X7' },
      { code: 'NEUROSURGERY', level: 'SECONDARY', schedule: 'ON_CALL' },
    ],
    equipment: [
      { code: 'VENTILATOR', name: 'ICU Ventilator', category: 'CRITICAL_CARE', count: 10 },
      { code: 'CT_SCANNER', name: 'CT Scanner', category: 'IMAGING', count: 1 },
    ],
    specialists: [
      { code: 'ORTHO_SURGEON', name: 'Orthopaedic Trauma Surgeon', count: 5, policy: 'IN_HOUSE_24X7' },
    ],
  },
  {
    code: 'DEMO-CHN-H03',
    name: 'Adyar Malar Demo Specialty Hospital',
    facilityType: 'TERTIARY',
    addressLine: 'Gandhi Nagar, Adyar, Chennai',
    lat: 13.0067,
    lng: 80.2565,
    phone: '+91-44-0000-0103',
    traumaLevel: 'LEVEL_2',
    capabilities: [
      { code: 'CARDIAC_ICU', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CATH_LAB', level: 'PRIMARY', schedule: '24X7' },
      { code: 'STROKE_THROMBOLYSIS', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
    ],
    equipment: [{ code: 'CATH_LAB', name: 'Cardiac Cath Lab', category: 'CARDIAC', count: 2 }],
    specialists: [
      { code: 'CARDIOLOGIST', name: 'Interventional Cardiologist', count: 3, policy: 'IN_HOUSE_24X7' },
    ],
  },
  {
    code: 'DEMO-CHN-H04',
    name: 'Egmore General Demo Government Hospital',
    facilityType: 'TERTIARY',
    addressLine: 'EVR Periyar Salai, Park Town, Chennai',
    lat: 13.0812,
    lng: 80.2772,
    phone: '+91-44-0000-0104',
    traumaLevel: 'LEVEL_1',
    capabilities: [
      { code: 'TRAUMA_OT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BURN_UNIT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'DIALYSIS', level: 'SECONDARY', schedule: 'ON_CALL' },
    ],
    equipment: [{ code: 'VENTILATOR', name: 'ICU Ventilator', category: 'CRITICAL_CARE', count: 18 }],
    specialists: [{ code: 'GENERAL_SURGEON', name: 'Trauma Surgeon', count: 6, policy: 'IN_HOUSE_24X7' }],
  },
  {
    code: 'DEMO-CHN-H05',
    name: 'Anna Nagar West Demo Hospital',
    facilityType: 'SECONDARY',
    addressLine: '2nd Avenue, Anna Nagar, Chennai',
    lat: 13.085,
    lng: 80.2101,
    phone: '+91-44-0000-0105',
    traumaLevel: 'LEVEL_3',
    capabilities: [
      { code: 'ORTHO_TRAUMA', level: 'SECONDARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'SECONDARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'LIMITED', schedule: 'ON_CALL' },
    ],
    equipment: [{ code: 'XRAY', name: 'Digital X-Ray', category: 'IMAGING', count: 2 }],
    specialists: [],
  },
  {
    code: 'DEMO-CHN-H06',
    name: 'Velachery Metro Demo Clinic & Trauma',
    facilityType: 'SECONDARY',
    addressLine: 'Velachery Bypass Rd, Chennai',
    lat: 12.9815,
    lng: 80.218,
    phone: '+91-44-0000-0106',
    traumaLevel: 'LEVEL_3',
    capabilities: [
      { code: 'ORTHO_TRAUMA', level: 'SECONDARY', schedule: 'ON_CALL' },
      { code: 'EMERG_OBSTETRIC', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'LIMITED', schedule: 'ON_CALL' },
    ],
    equipment: [{ code: 'VENTILATOR', name: 'Transport Ventilator', category: 'CRITICAL_CARE', count: 3 }],
    specialists: [],
  },
  {
    code: 'DEMO-CHN-H07',
    name: 'OMR Sholinganallur Demo Global Hospital',
    facilityType: 'TERTIARY',
    addressLine: 'Cheran Nagar, Perumbakkam, Chennai',
    lat: 12.9056,
    lng: 80.2072,
    phone: '+91-44-0000-0107',
    traumaLevel: 'LEVEL_1',
    capabilities: [
      { code: 'TRAUMA_OT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'NEUROSURGERY', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'MRI_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'PRIMARY', schedule: '24X7' },
      { code: 'PICU', level: 'PRIMARY', schedule: '24X7' },
    ],
    equipment: [
      { code: 'MRI', name: '3T MRI Scanner', category: 'IMAGING', count: 1 },
      { code: 'VENTILATOR', name: 'ICU Ventilator', category: 'CRITICAL_CARE', count: 12 },
    ],
    specialists: [
      { code: 'NEUROSURGEON', name: 'Neurosurgeon', count: 2, policy: 'IN_HOUSE_24X7' },
    ],
  },
  {
    code: 'DEMO-CHN-H08',
    name: 'Mylapore Coastal Demo Nursing Home',
    facilityType: 'CLINIC',
    addressLine: 'Luz Church Road, Mylapore, Chennai',
    lat: 13.0368,
    lng: 80.2676,
    phone: '+91-44-0000-0108',
    traumaLevel: 'BASIC',
    capabilities: [{ code: 'ORTHO_TRAUMA', level: 'LIMITED', schedule: 'ON_CALL' }],
    equipment: [],
    specialists: [],
  },
  {
    code: 'DEMO-CHN-H09',
    name: 'Porur Ramachandra Demo Medical Center',
    facilityType: 'TERTIARY',
    addressLine: 'Mount Poonamallee Rd, Porur, Chennai',
    lat: 13.0382,
    lng: 80.1419,
    phone: '+91-44-0000-0109',
    traumaLevel: 'LEVEL_1',
    capabilities: [
      { code: 'TRAUMA_OT', level: 'PRIMARY', schedule: '24X7' },
      { code: 'ICU_VENTILATOR', level: 'PRIMARY', schedule: '24X7' },
      { code: 'CT_SCAN', level: 'PRIMARY', schedule: '24X7' },
      { code: 'BLOOD_BANK', level: 'PRIMARY', schedule: '24X7' },
      { code: 'NICU', level: 'PRIMARY', schedule: '24X7' },
      { code: 'PICU', level: 'PRIMARY', schedule: '24X7' },
      { code: 'STROKE_THROMBOLYSIS', level: 'SECONDARY', schedule: 'ON_CALL' },
    ],
    equipment: [{ code: 'VENTILATOR', name: 'ICU Ventilator', category: 'CRITICAL_CARE', count: 16 }],
    specialists: [{ code: 'INTENSIVIST', name: 'Critical Care Intensivist', count: 4, policy: 'IN_HOUSE_24X7' }],
  },
];

const CHENNAI_AMBULANCES = [
  { callSign: 'DEMO-CHN-A01', vehicle: 'TN-01-DM-1001', type: 'ALS', station: 'Guindy Hub', lat: 13.0067, lng: 80.2206 },
  { callSign: 'DEMO-CHN-A02', vehicle: 'TN-01-DM-1002', type: 'MICU', station: 'T. Nagar Base', lat: 13.0418, lng: 80.2341 },
  { callSign: 'DEMO-CHN-A03', vehicle: 'TN-01-DM-1003', type: 'ALS', station: 'Adyar Station', lat: 13.0012, lng: 80.2565 },
  { callSign: 'DEMO-CHN-A04', vehicle: 'TN-01-DM-1004', type: 'BLS', station: 'Egmore Post', lat: 13.0732, lng: 80.2609 },
  { callSign: 'DEMO-CHN-A05', vehicle: 'TN-01-DM-1005', type: 'ALS', station: 'Anna Nagar Hub', lat: 13.0850, lng: 80.2101 },
  { callSign: 'DEMO-CHN-A06', vehicle: 'TN-01-DM-1006', type: 'BLS', station: 'Velachery Post', lat: 12.9784, lng: 80.2212 },
  { callSign: 'DEMO-CHN-A07', vehicle: 'TN-01-DM-1007', type: 'MICU', station: 'Porur Junction', lat: 13.0358, lng: 80.1582 },
  { callSign: 'DEMO-CHN-A08', vehicle: 'TN-01-DM-1008', type: 'ALS', station: 'Mylapore Tank', lat: 13.0339, lng: 80.2698 },
  { callSign: 'DEMO-CHN-A09', vehicle: 'TN-01-DM-1009', type: 'BLS', station: 'Tambaram Gate', lat: 12.9249, lng: 80.1000 },
  { callSign: 'DEMO-CHN-A10', vehicle: 'TN-01-DM-1010', type: 'ALS', station: 'OMR Perungudi', lat: 12.9654, lng: 80.2461 },
  { callSign: 'DEMO-CHN-A11', vehicle: 'TN-01-DM-1011', type: 'NEONATAL', station: 'Sholinganallur', lat: 12.9010, lng: 80.2279 },
  { callSign: 'DEMO-CHN-A12', vehicle: 'TN-01-DM-1012', type: 'ALS', station: 'Nungambakkam', lat: 13.0569, lng: 80.2425 },
] as const;

const CHENNAI_INCIDENTS = [
  {
    code: 'DEMO-INC-CHN-001',
    type: 'ROAD_TRAFFIC_ACCIDENT',
    severity: 'CRITICAL',
    address: 'Kathipara Flyover Merge, Guindy, Chennai',
    landmark: 'Near Guindy Metro Station',
    caller: 'DEMO caller — eyewitness (+91-00000-00001)',
    lat: 13.0082,
    lng: 80.2035,
    patients: 2,
  },
  {
    code: 'DEMO-INC-CHN-002',
    type: 'ROAD_TRAFFIC_ACCIDENT',
    severity: 'HIGH',
    address: 'Anna Salai near Saidapet Signal, Chennai',
    landmark: 'Opposite Saidapet Court',
    caller: 'DEMO caller — traffic marshal (+91-00000-00002)',
    lat: 13.0213,
    lng: 80.2231,
    patients: 1,
  },
  {
    code: 'DEMO-INC-CHN-003',
    type: 'CARDIAC_EMERGENCY',
    severity: 'CRITICAL',
    address: 'OMR Service Road, Thoraipakkam, Chennai',
    landmark: 'Near IT Corridor Bus Stop',
    caller: 'DEMO caller — colleague (+91-00000-00003)',
    lat: 12.9416,
    lng: 80.2362,
    patients: 1,
  },
  {
    code: 'DEMO-INC-CHN-004',
    type: 'TRAUMA_FALL',
    severity: 'MODERATE',
    address: '2nd Avenue Main Rd, Anna Nagar, Chennai',
    landmark: 'Near Tower Park',
    caller: 'DEMO caller — security desk (+91-00000-00004)',
    lat: 13.0845,
    lng: 80.2145,
    patients: 1,
  },
] as const;

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run Chennai DEMO seed in production environment.');
  }

  const pool = createDbPool(env);
  try {
    await withTransaction(pool, async (client) => {
      // Load capability UUID map
      const capRes = await client.query<{ id: string; code: string }>(
        'SELECT id, code FROM clinical_capabilities',
      );
      const capMap = new Map(capRes.rows.map((r) => [r.code, r.id]));

      // Ensure a creator user exists (use existing demo CRO or any active user)
      let actorId: string | null = null;
      const userRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE email = 'demo-control-room@demo.rescuechain.local' LIMIT 1`,
      );
      actorId = userRes.rows[0]?.id ?? null;
      if (!actorId) {
        const anyUser = await client.query<{ id: string }>('SELECT id FROM users LIMIT 1');
        actorId = anyUser.rows[0]?.id ?? null;
      }

      // 1. Hospitals (idempotent upsert by code)
      let firstHospitalId: string | null = null;
      for (const h of CHENNAI_HOSPITALS) {
        const hRes = await client.query<{ id: string }>(
          `
          INSERT INTO hospitals (
            code, name, facility_type, address_line, city, state,
            location, emergency_phone, trauma_level, is_24x7, is_active, is_simulated
          )
          VALUES (
            $1, $2, $3, $4, 'Chennai', 'Tamil Nadu',
            ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
            $7, $8, TRUE, TRUE, TRUE
          )
          ON CONFLICT (code) DO UPDATE
            SET name = EXCLUDED.name,
                trauma_level = EXCLUDED.trauma_level,
                is_simulated = TRUE
          RETURNING id
          `,
          [h.code, h.name, h.facilityType, h.addressLine, h.lng, h.lat, h.phone, h.traumaLevel],
        );
        const hospitalId = hRes.rows[0]!.id;
        if (!firstHospitalId) firstHospitalId = hospitalId;

        // Primary contact (insert only if none exists)
        const existingContact = await client.query(
          `SELECT 1 FROM hospital_contacts WHERE hospital_id = $1 AND contact_type = 'EMERGENCY_DESK' LIMIT 1`,
          [hospitalId],
        );
        if (existingContact.rowCount === 0) {
          await client.query(
            `
            INSERT INTO hospital_contacts (hospital_id, contact_type, name, phone, available_hours, is_primary, is_active)
            VALUES ($1, 'EMERGENCY_DESK', $2, $3, '24x7', TRUE, TRUE)
            `,
            [hospitalId, `${h.name} Emergency Desk`, h.phone],
          );
        }

        // Capabilities
        for (const cap of h.capabilities) {
          const capId = capMap.get(cap.code);
          if (!capId) continue;
          await client.query(
            `
            INSERT INTO hospital_capabilities (hospital_id, capability_id, capability_level, service_schedule, is_listed_active)
            VALUES ($1, $2, $3, $4, TRUE)
            ON CONFLICT (hospital_id, capability_id) DO NOTHING
            `,
            [hospitalId, capId, cap.level, cap.schedule],
          );
        }

        // Equipment
        for (const eq of h.equipment) {
          await client.query(
            `
            INSERT INTO hospital_equipment (hospital_id, equipment_code, equipment_name, category, declared_count, is_listed_active)
            VALUES ($1, $2, $3, $4, $5, TRUE)
            ON CONFLICT (hospital_id, equipment_code) DO NOTHING
            `,
            [hospitalId, eq.code, eq.name, eq.category, eq.count],
          );
        }

        // Specialists
        for (const sp of h.specialists) {
          await client.query(
            `
            INSERT INTO hospital_specialists (hospital_id, specialty_code, specialty_name, declared_count, on_call_policy, is_listed_active)
            VALUES ($1, $2, $3, $4, $5, TRUE)
            ON CONFLICT (hospital_id, specialty_code) DO NOTHING
            `,
            [hospitalId, sp.code, sp.name, sp.count, sp.policy],
          );
        }
      }

      // 2. Ambulances + initial SIMULATED_GPS positions
      let firstAmbulanceId: string | null = null;
      for (const a of CHENNAI_AMBULANCES) {
        const aRes = await client.query<{ id: string }>(
          `
          INSERT INTO ambulances (
            vehicle_number, call_sign, ambulance_type, home_station_name,
            home_location, status, is_active, is_simulated
          )
          VALUES (
            $1, $2, $3, $4,
            ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography,
            'AVAILABLE', TRUE, TRUE
          )
          ON CONFLICT (call_sign) DO UPDATE
            SET home_station_name = EXCLUDED.home_station_name,
                is_simulated = TRUE
          RETURNING id
          `,
          [a.vehicle, a.callSign, a.type, a.station, a.lng, a.lat],
        );
        const ambulanceId = aRes.rows[0]!.id;
        if (!firstAmbulanceId) firstAmbulanceId = ambulanceId;

        await client.query(
          `
          INSERT INTO ambulance_current_locations (
            ambulance_id, location, accuracy_meters, speed_kmh, heading_degrees,
            source, is_simulated, recorded_at, received_at
          )
          VALUES (
            $1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
            8, 0, 0, 'SIMULATED_GPS', TRUE, NOW(), NOW()
          )
          ON CONFLICT (ambulance_id) DO NOTHING
          `,
          [ambulanceId, a.lng, a.lat],
        );
      }

      // 3. Link existing demo users so one-click demo logins land inside working units/hospitals
      if (firstHospitalId) {
        await client.query(
          `
          UPDATE users
          SET hospital_id = $1
          WHERE email = 'demo-hospital@demo.rescuechain.local' AND hospital_id IS NULL
          `,
          [firstHospitalId],
        );
      }

      if (firstAmbulanceId) {
        const crewUsers = await client.query<{ id: string; email: string }>(
          `
          SELECT id, email FROM users
          WHERE email IN ('demo-driver@demo.rescuechain.local', 'demo-medical@demo.rescuechain.local')
          `,
        );
        for (const cu of crewUsers.rows) {
          const crewRole = cu.email.includes('medical') ? 'MEDICAL_STAFF' : 'DRIVER';
          await client.query(
            `
            INSERT INTO ambulance_crew_assignments (ambulance_id, user_id, crew_role, is_active, assigned_by)
            VALUES ($1, $2, $3, TRUE, $4)
            ON CONFLICT DO NOTHING
            `,
            [firstAmbulanceId, cu.id, crewRole, actorId],
          );
        }
      }

      // 4. Incidents (only if actor exists)
      if (actorId) {
        for (const inc of CHENNAI_INCIDENTS) {
          const inserted = await client.query<{ id: string }>(
            `
            INSERT INTO incidents (
              incident_code, incident_type, severity_level, status,
              location, address_summary, landmark, caller_summary,
              patient_count, created_by, is_simulated
            )
            VALUES (
              $1, $2, $3, 'REPORTED',
              ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
              $6, $7, $8, $9, $10, TRUE
            )
            ON CONFLICT (incident_code) DO NOTHING
            RETURNING id
            `,
            [
              inc.code,
              inc.type,
              inc.severity,
              inc.lng,
              inc.lat,
              inc.address,
              inc.landmark,
              inc.caller,
              inc.patients,
              actorId,
            ],
          );
          if (inserted.rows[0]?.id) {
            await client.query(
              `
              INSERT INTO incident_status_history (incident_id, from_status, to_status, changed_by, reason)
              VALUES ($1, NULL, 'REPORTED', $2, 'DEMO Chennai seed incident created')
              `,
              [inserted.rows[0].id, actorId],
            );
          }
        }
      }
    });

    process.stdout.write(
      `Chennai DEMO seed completed idempotently:\n` +
        `  - Hospitals: ${CHENNAI_HOSPITALS.length} (DEMO-CHN-H01..H09)\n` +
        `  - Ambulances: ${CHENNAI_AMBULANCES.length} (DEMO-CHN-A01..A12)\n` +
        `  - Incidents: ${CHENNAI_INCIDENTS.length} (DEMO-INC-CHN-001..004)\n`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
