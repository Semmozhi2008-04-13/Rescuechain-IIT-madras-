import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import { ACCESS_COOKIE_NAME } from '../src/modules/auth/cookies';
import { signAccessToken } from '../src/modules/auth/tokens';
import type { RoleCode } from '../src/modules/users/users.types';
import { makeParsedTestEnv } from './helpers/testEnv';

const env = makeParsedTestEnv();
const SECRET = env.JWT_ACCESS_SECRET;
const INC_ID = '11111111-1111-4111-8111-111111111111';
const AMB_ID = 'aaaa1111-1111-4111-8111-111111111111';

function makeCookie(roles: RoleCode[]): string {
  const token = signAccessToken(
    {
      sub: '99999999-9999-4999-8999-999999999999',
      email: 'control@demo.rescuechain.local',
      roles,
      hospitalId: null,
      canAuthorClinicalRequirements: roles.includes('MEDICAL_STAFF'),
    },
    SECRET,
    300,
  );
  return `${ACCESS_COOKIE_NAME}=${token}`;
}

function buildApp() {
  const logger = createLogger(env);
  const dbPool = {
    query: vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM users u')) {
        return Promise.resolve({
          rows: [
            {
              id: '99999999-9999-4999-8999-999999999999',
              email: 'control@demo.rescuechain.local',
              password_hash: '$SIMULATED$',
              full_name: 'Control Operator',
              phone: null,
              hospital_id: null,
              is_active: true,
              must_change_password: false,
              last_login_at: null,
              roles: ['CONTROL_ROOM_OPERATOR'],
              can_author_clinical_requirements: false,
              active_ambulance_id: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        });
      }
      if (sql.includes("a.status = 'AVAILABLE'")) {
        return Promise.resolve({
          rows: [
            {
              id: AMB_ID,
              vehicle_number: 'SIM-KA-01-0001',
              call_sign: 'SIM-AMB-01',
              ambulance_type: 'ALS',
              home_station_name: 'Central Station',
              home_lat: 12.97,
              home_lng: 77.6,
              status: 'AVAILABLE',
              is_active: true,
              is_simulated: true,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              loc_lat: 12.97,
              loc_lng: 77.6,
              accuracy_meters: '8.5',
              speed_kmh: '0',
              heading_degrees: '0',
              loc_source: 'SIMULATED_GPS',
              loc_is_simulated: true,
              recorded_at: new Date().toISOString(),
              received_at: new Date().toISOString(),
            },
          ],
        });
      }
      return Promise.resolve({ rows: [] });
    }),
  };

  return createApp({ env, logger, dbPool });
}

describe('Incidents & Ambulances REST API routes', () => {
  it('requires authentication on incident and ambulance routes', async () => {
    const app = buildApp();

    expect((await request(app).get('/api/v1/ambulances/available')).status).toBe(401);
    expect((await request(app).get('/api/v1/incidents')).status).toBe(401);
    expect((await request(app).post('/api/v1/incidents').send({})).status).toBe(401);
  });

  it('lists available ambulances for CONTROL_ROOM_OPERATOR and blocks AMBULANCE_DRIVER', async () => {
    const app = buildApp();

    const okRes = await request(app)
      .get('/api/v1/ambulances/available')
      .set('Cookie', makeCookie(['CONTROL_ROOM_OPERATOR']));
    expect(okRes.status).toBe(200);
    expect(okRes.body.data).toHaveLength(1);
    expect(okRes.body.data[0].callSign).toBe('SIM-AMB-01');

    const deniedRes = await request(app)
      .get('/api/v1/ambulances/available')
      .set('Cookie', makeCookie(['AMBULANCE_DRIVER']));
    expect(deniedRes.status).toBe(403);
  });

  it('restricts incident creation & assignment to CONTROL_ROOM_OPERATOR', async () => {
    const app = buildApp();
    const payload = {
      incidentType: 'ROAD_TRAFFIC_ACCIDENT',
      severityLevel: 'CRITICAL',
      latitude: 12.9716,
      longitude: 77.5946,
      addressSummary: 'Demo Junction',
    };

    const coordDenied = await request(app)
      .post('/api/v1/incidents')
      .set('Cookie', makeCookie(['EMERGENCY_COORDINATOR']))
      .send(payload);
    expect(coordDenied.status).toBe(403);

    const badCoord = await request(app)
      .post('/api/v1/incidents')
      .set('Cookie', makeCookie(['CONTROL_ROOM_OPERATOR']))
      .send({ ...payload, latitude: 199 });
    expect(badCoord.status).toBe(400);
    expect(badCoord.body.error.code).toBe('VALIDATION_ERROR');

    const assignDenied = await request(app)
      .post(`/api/v1/incidents/${INC_ID}/assign-ambulance`)
      .set('Cookie', makeCookie(['MEDICAL_STAFF']))
      .send({ ambulanceId: AMB_ID });
    expect(assignDenied.status).toBe(403);
  });

  it('validates reassign-ambulance requires a non-empty reason', async () => {
    const app = buildApp();

    const res = await request(app)
      .post(`/api/v1/incidents/${INC_ID}/reassign-ambulance`)
      .set('Cookie', makeCookie(['CONTROL_ROOM_OPERATOR']))
      .send({ newAmbulanceId: AMB_ID, reason: '' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
