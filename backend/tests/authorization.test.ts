import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import { createAuthenticateMiddleware } from '../src/middleware/authenticate';
import {
  requireAmbulanceScope,
  requireClinicalAuthoring,
  requireHospitalScope,
  requirePermissions,
  requireRoles,
} from '../src/middleware/authorize';
import { ACCESS_COOKIE_NAME } from '../src/modules/auth/cookies';
import { signAccessToken } from '../src/modules/auth/tokens';
import type { RoleCode } from '../src/modules/users/users.types';
import { canJoinRoom } from '../src/realtime/socketServer';
import { sendSuccess } from '../src/utils/response';
import { makeParsedTestEnv } from './helpers/testEnv';

const env = makeParsedTestEnv();
const SECRET = env.JWT_ACCESS_SECRET;
const HOSP_A = 'aaaa1111-1111-4111-8111-111111111111';
const HOSP_B = 'bbbb2222-2222-4222-8222-222222222222';
const AMB_1 = 'cccc3333-3333-4333-8333-333333333333';
const AMB_2 = 'dddd4444-4444-4444-8444-444444444444';
const INC_1 = 'eeee5555-5555-4555-8555-555555555555';

function makeCookie(
  roles: RoleCode[],
  options: {
    userId?: string;
    hospitalId?: string | null;
    canAuthorClinicalRequirements?: boolean;
    expiresInSeconds?: number;
  } = {},
): string {
  const token = signAccessToken(
    {
      sub: options.userId ?? '11111111-1111-4111-8111-111111111111',
      email: 'user@demo.rescuechain.local',
      roles,
      hospitalId: options.hospitalId ?? null,
      canAuthorClinicalRequirements:
        options.canAuthorClinicalRequirements ?? roles.includes('MEDICAL_STAFF'),
    },
    SECRET,
    options.expiresInSeconds ?? 300,
  );
  return `${ACCESS_COOKIE_NAME}=${token}`;
}

function buildAuthTestApp() {
  const logger = createLogger(env);
  const authenticate = createAuthenticateMiddleware({ jwtAccessSecret: SECRET });

  // Mock pool so built-in /users /roles /audit-logs see active users without live DB
  const dbPool = {
    query: vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM users u')) {
        return Promise.resolve({
          rows: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              email: 'user@demo.rescuechain.local',
              password_hash: '$SIMULATED$',
              full_name: 'Demo User',
              phone: null,
              hospital_id: HOSP_A,
              is_active: true,
              must_change_password: false,
              last_login_at: null,
              roles: ['ADMIN'],
              can_author_clinical_requirements: false,
              active_ambulance_id: AMB_1,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
        });
      }
      if (sql.includes('FROM roles')) {
        return Promise.resolve({
          rows: [
            {
              id: 'r1',
              code: 'ADMIN',
              name: 'Admin',
              description: 'Admin',
              is_system_role: true,
              can_author_clinical_requirements: false,
            },
          ],
        });
      }
      return Promise.resolve({ rows: [] });
    }),
  };

  return createApp({
    env,
    logger,
    dbPool,
    configureRoutes: (apiRouter) => {
      apiRouter.get(
        '/test/admin-only',
        authenticate,
        requireRoles('ADMIN'),
        (req, res) => sendSuccess(req, res, { ok: true }),
      );
      apiRouter.post(
        '/test/clinical',
        authenticate,
        requireClinicalAuthoring(),
        (req, res) => sendSuccess(req, res, { ok: true }),
      );
      apiRouter.get(
        '/test/hospitals/:hospitalId/private',
        authenticate,
        requireHospitalScope((req) => req.params.hospitalId as string),
        (req, res) => sendSuccess(req, res, { ok: true }),
      );
      apiRouter.post(
        '/test/ambulances/:ambulanceId/gps',
        authenticate,
        requirePermissions('ambulances:gps_submit'),
        requireAmbulanceScope(
          (req) => req.params.ambulanceId as string,
          async (_userId, ambulanceId) => ambulanceId === AMB_1,
        ),
        (req, res) => sendSuccess(req, res, { ok: true }),
      );
    },
  });
}

describe('HTTP authentication, RBAC & resource-level authorization', () => {
  it('blocks unauthenticated requests with 401 UNAUTHENTICATED', async () => {
    const app = buildAuthTestApp();

    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/v1/users')).status).toBe(401);
    expect((await request(app).get('/api/v1/roles')).status).toBe(401);
    expect((await request(app).get('/api/v1/audit-logs')).status).toBe(401);
    expect((await request(app).get('/api/v1/test/admin-only')).status).toBe(401);
  });

  it('blocks expired session cookie with 401 TOKEN_EXPIRED', async () => {
    const app = buildAuthTestApp();
    const expiredCookie = makeCookie(['ADMIN'], { expiresInSeconds: -10 });

    const res = await request(app)
      .get('/api/v1/test/admin-only')
      .set('Cookie', expiredCookie);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('restricts ADMIN-only endpoints across all other roles', async () => {
    const app = buildAuthTestApp();
    const nonAdminRoles: RoleCode[] = [
      'CONTROL_ROOM_OPERATOR',
      'AMBULANCE_DRIVER',
      'MEDICAL_STAFF',
      'HOSPITAL_REPRESENTATIVE',
      'EMERGENCY_COORDINATOR',
    ];

    for (const role of nonAdminRoles) {
      const res = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Cookie', makeCookie([role]));
      expect(res.status).toBe(403);
    }

    const adminRes = await request(app)
      .get('/api/v1/test/admin-only')
      .set('Cookie', makeCookie(['ADMIN']));
    expect(adminRes.status).toBe(200);
  });

  it('restricts clinical requirement authoring strictly to MEDICAL_STAFF', async () => {
    const app = buildAuthTestApp();
    const blockedRoles: RoleCode[] = [
      'ADMIN',
      'CONTROL_ROOM_OPERATOR',
      'AMBULANCE_DRIVER',
      'HOSPITAL_REPRESENTATIVE',
      'EMERGENCY_COORDINATOR',
    ];

    for (const role of blockedRoles) {
      const res = await request(app)
        .post('/api/v1/test/clinical')
        .set('Cookie', makeCookie([role]));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CLINICAL_AUTH_REQUIRED');
    }

    const allowed = await request(app)
      .post('/api/v1/test/clinical')
      .set('Cookie', makeCookie(['MEDICAL_STAFF'], { canAuthorClinicalRequirements: true }));
    expect(allowed.status).toBe(200);
  });

  it('enforces hospital resource scope for HOSPITAL_REPRESENTATIVE', async () => {
    const app = buildAuthTestApp();
    const repCookie = makeCookie(['HOSPITAL_REPRESENTATIVE'], { hospitalId: HOSP_A });

    const own = await request(app)
      .get(`/api/v1/test/hospitals/${HOSP_A}/private`)
      .set('Cookie', repCookie);
    expect(own.status).toBe(200);

    const other = await request(app)
      .get(`/api/v1/test/hospitals/${HOSP_B}/private`)
      .set('Cookie', repCookie);
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('RESOURCE_SCOPE_DENIED');
  });

  it('enforces ambulance roster scope for AMBULANCE_DRIVER', async () => {
    const app = buildAuthTestApp();
    const driverCookie = makeCookie(['AMBULANCE_DRIVER']);

    const assigned = await request(app)
      .post(`/api/v1/test/ambulances/${AMB_1}/gps`)
      .set('Cookie', driverCookie);
    expect(assigned.status).toBe(200);

    const unassigned = await request(app)
      .post(`/api/v1/test/ambulances/${AMB_2}/gps`)
      .set('Cookie', driverCookie);
    expect(unassigned.status).toBe(403);
    expect(unassigned.body.error.code).toBe('RESOURCE_SCOPE_DENIED');
  });
});

describe('Socket.IO room authorization (canJoinRoom)', () => {
  it('allows only authorised roles and resource owners to join rooms', async () => {
    const driver = {
      id: 'u-driver',
      email: 'd@demo.local',
      roles: ['AMBULANCE_DRIVER'] as RoleCode[],
      permissions: [],
      hospitalId: null,
      canAuthorClinicalRequirements: false,
    };

    const hospRep = {
      id: 'u-hosp',
      email: 'h@demo.local',
      roles: ['HOSPITAL_REPRESENTATIVE'] as RoleCode[],
      permissions: [],
      hospitalId: HOSP_A,
      canAuthorClinicalRequirements: false,
    };

    const coordinator = {
      id: 'u-coord',
      email: 'c@demo.local',
      roles: ['EMERGENCY_COORDINATOR'] as RoleCode[],
      permissions: [],
      hospitalId: null,
      canAuthorClinicalRequirements: false,
    };

    const checks = {
      isUserRosteredOnAmbulance: async (_u: string, a: string) => a === AMB_1,
      isUserAssignedToIncident: async (_u: string, i: string) => i === INC_1,
      hospitalHasActiveReferral: async (h: string, i: string) => h === HOSP_A && i === INC_1,
    };

    expect(await canJoinRoom(driver, 'control-room', checks)).toBe(false);
    expect(await canJoinRoom(driver, `ambulance:${AMB_1}`, checks)).toBe(true);
    expect(await canJoinRoom(driver, `ambulance:${AMB_2}`, checks)).toBe(false);
    expect(await canJoinRoom(driver, `incident:${INC_1}`, checks)).toBe(true);

    expect(await canJoinRoom(hospRep, `hospital:${HOSP_A}`, checks)).toBe(true);
    expect(await canJoinRoom(hospRep, `hospital:${HOSP_B}`, checks)).toBe(false);
    expect(await canJoinRoom(hospRep, `incident:${INC_1}`, checks)).toBe(true);

    expect(await canJoinRoom(coordinator, 'coordinators', checks)).toBe(true);
    expect(await canJoinRoom(coordinator, `incident:${INC_1}`, checks)).toBe(true);
    expect(await canJoinRoom(coordinator, 'invalid-room', checks)).toBe(false);
  });
});
