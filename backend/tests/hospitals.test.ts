import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import { ACCESS_COOKIE_NAME } from '../src/modules/auth/cookies';
import { signAccessToken } from '../src/modules/auth/tokens';
import {
  nearbyHospitalsQuerySchema,
  updateHospitalBodySchema,
} from '../src/modules/hospitals/hospitals.schema';
import { evaluateHospitalCapabilityMatch } from '../src/modules/hospitals/hospitals.types';
import type { RoleCode } from '../src/modules/users/users.types';
import { makeParsedTestEnv } from './helpers/testEnv';

const env = makeParsedTestEnv();
const SECRET = env.JWT_ACCESS_SECRET;
const HOSP_A = 'aaaa1111-1111-4111-8111-111111111111';
const HOSP_B = 'bbbb2222-2222-4222-8222-222222222222';

function makeCookie(roles: RoleCode[], hospitalId: string | null = null): string {
  const token = signAccessToken(
    {
      sub: '99999999-9999-4999-8999-999999999999',
      email: 'coord@demo.rescuechain.local',
      roles,
      hospitalId,
      canAuthorClinicalRequirements: false,
    },
    SECRET,
    300,
  );
  return `${ACCESS_COOKIE_NAME}=${token}`;
}

describe('Clinical capability matching & geospatial query schemas', () => {
  it('filters mandatory capabilities strictly and reports exact missing codes', () => {
    const matched = evaluateHospitalCapabilityMatch(
      ['TRAUMA_OT', 'CT_SCAN', 'ICU_VENTILATOR', 'BLOOD_BANK'],
      ['TRAUMA_OT', 'CT_SCAN'],
      ['BLOOD_BANK', 'MRI_SCAN'],
    );
    expect(matched.eligible).toBe(true);
    expect(matched.matchedMandatoryCodes).toEqual(['TRAUMA_OT', 'CT_SCAN']);
    expect(matched.missingMandatoryCodes).toEqual([]);
    expect(matched.matchedPreferredCodes).toEqual(['BLOOD_BANK']);

    const excluded = evaluateHospitalCapabilityMatch(
      ['CT_SCAN', 'ICU_VENTILATOR'],
      ['CT_SCAN', 'CATH_LAB'],
      [],
    );
    expect(excluded.eligible).toBe(false);
    expect(excluded.missingMandatoryCodes).toEqual(['CATH_LAB']);
  });

  it('parses nearby query parameters and validates coordinates & paired location updates', () => {
    const parsed = nearbyHospitalsQuerySchema.safeParse({
      lat: '12.9716',
      lng: '77.5946',
      radiusMeters: '10000',
      capabilityCodes: 'cath_lab, icu_ventilator',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.capabilityCodes).toEqual(['CATH_LAB', 'ICU_VENTILATOR']);
    }

    expect(
      nearbyHospitalsQuerySchema.safeParse({ lat: '99', lng: '77.59' }).success,
    ).toBe(false);

    // Updating latitude without longitude must fail
    expect(updateHospitalBodySchema.safeParse({ latitude: 12.97 }).success).toBe(false);
    expect(
      updateHospitalBodySchema.safeParse({ latitude: 12.97, longitude: 77.59 }).success,
    ).toBe(true);
  });
});

describe('Hospitals REST discovery & authorization', () => {
  function buildApp() {
    const logger = createLogger(env);
    const dbPool = {
      query: vi.fn().mockImplementation((sql: string) => {
        if (sql.includes('FROM users u')) {
          return Promise.resolve({
            rows: [
              {
                id: '99999999-9999-4999-8999-999999999999',
                email: 'coord@demo.rescuechain.local',
                password_hash: '$SIMULATED$',
                full_name: 'Demo Coordinator',
                phone: null,
                hospital_id: HOSP_A,
                is_active: true,
                must_change_password: false,
                last_login_at: null,
                roles: ['EMERGENCY_COORDINATOR'],
                can_author_clinical_requirements: false,
                active_ambulance_id: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          });
        }
        if (sql.includes('ST_DWithin')) {
          return Promise.resolve({
            rows: [
              {
                id: HOSP_A,
                code: 'SIM-HOSP-03',
                name: '[SIMULATED] Eastfield Community Clinic',
                facility_type: 'PRIMARY',
                address_line: '15 Demo Feeder Street',
                city: 'Bengaluru',
                state: 'Karnataka',
                postal_code: '560008',
                lat: 12.975,
                lng: 77.615,
                emergency_phone: '+91-80-0000-0103',
                switchboard_phone: null,
                trauma_level: 'BASIC',
                is_24x7: true,
                is_active: true,
                is_simulated: true,
                directory_verified_at: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                straight_line_distance_m: '2200.50',
                listed_capability_codes: [],
              },
              {
                id: HOSP_B,
                code: 'SIM-HOSP-02',
                name: '[SIMULATED] Northside Cardiac Institute',
                facility_type: 'SPECIALTY',
                address_line: '42 Demo Ring Road',
                city: 'Bengaluru',
                state: 'Karnataka',
                postal_code: '560003',
                lat: 13.01,
                lng: 77.58,
                emergency_phone: '+91-80-0000-0102',
                switchboard_phone: null,
                trauma_level: 'LEVEL_2',
                is_24x7: true,
                is_active: true,
                is_simulated: true,
                directory_verified_at: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                straight_line_distance_m: '4550.25',
                listed_capability_codes: ['CATH_LAB', 'ICU_VENTILATOR'],
              },
            ],
          });
        }
        return Promise.resolve({ rows: [] });
      }),
    };
    return createApp({ env, logger, dbPool });
  }

  it('partitions nearby hospitals into eligible and excluded with NOT_VERIFIED_LIVE notice', async () => {
    const app = buildApp();
    const res = await request(app)
      .get('/api/v1/hospitals/nearby')
      .query({ lat: 12.9716, lng: 77.5946, radiusMeters: 10000, capabilityCodes: 'CATH_LAB' })
      .set('Cookie', makeCookie(['EMERGENCY_COORDINATOR']));

    expect(res.status).toBe(200);
    expect(res.body.data.clinicalFilterApplied).toBe(true);
    expect(res.body.data.eligible).toHaveLength(1);
    expect(res.body.data.eligible[0].hospital.code).toBe('SIM-HOSP-02');
    expect(res.body.data.eligible[0].readinessNotice).toBe('NOT_VERIFIED_LIVE');
    expect(res.body.data.eligible[0].distanceNotice).toBe('STRAIGHT_LINE_DISTANCE_NOT_ROAD_ETA');

    // Closer basic clinic is transparently returned in excluded list with missing capability
    expect(res.body.data.excluded).toHaveLength(1);
    expect(res.body.data.excluded[0].hospital.code).toBe('SIM-HOSP-03');
    expect(res.body.data.excluded[0].match.missingMandatoryCodes).toEqual(['CATH_LAB']);
  });

  it('enforces HOSPITAL_REPRESENTATIVE scope on profile/capability updates', async () => {
    const app = buildApp();
    const repCookie = makeCookie(['HOSPITAL_REPRESENTATIVE'], HOSP_A);

    const otherHospital = await request(app)
      .patch(`/api/v1/hospitals/${HOSP_B}`)
      .set('Cookie', repCookie)
      .send({ name: 'Unauthorized Rename' });

    expect(otherHospital.status).toBe(403);
    expect(otherHospital.body.error.code).toBe('RESOURCE_SCOPE_DENIED');
  });

  it('restricts hospital creation strictly to ADMIN', async () => {
    const app = buildApp();
    const res = await request(app)
      .post('/api/v1/hospitals')
      .set('Cookie', makeCookie(['EMERGENCY_COORDINATOR']))
      .send({
        code: 'SIM-NEW',
        name: 'Test Hospital',
        facilityType: 'TERTIARY',
        addressLine: '123 Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        latitude: 12.97,
        longitude: 77.59,
        emergencyPhone: '+91-80-1111-2222',
      });
    expect(res.status).toBe(403);
  });
});
