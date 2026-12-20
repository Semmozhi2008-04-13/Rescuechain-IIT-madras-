import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { AmbulancesRepository } from '../src/modules/ambulances/ambulances.repository';
import type { AmbulanceRecord } from '../src/modules/ambulances/ambulances.types';
import type { AuditService } from '../src/modules/audit/audit.service';
import type { IncidentsRepository } from '../src/modules/incidents/incidents.repository';
import { IncidentsService } from '../src/modules/incidents/incidents.service';
import {
  isAssignmentTransitionAllowed,
  isIncidentTransitionAllowed,
  type AmbulanceAssignmentRecord,
  type IncidentRecord,
} from '../src/modules/incidents/incidents.types';
import {
  assignAmbulanceBodySchema,
  createIncidentBodySchema,
  reassignAmbulanceBodySchema,
  updateIncidentStatusBodySchema,
} from '../src/modules/incidents/incidents.schema';
import type { UsersRepository } from '../src/modules/users/users.repository';

const INC_ID = '11111111-1111-4111-8111-111111111111';
const AMB_1 = 'aaaa1111-1111-4111-8111-111111111111';
const AMB_2 = 'bbbb2222-2222-4222-8222-222222222222';
const ASGN_1 = 'cccc3333-3333-4333-8333-333333333333';
const ASGN_2 = 'dddd4444-4444-4444-8444-444444444444';
const ACTOR = { id: '99999999-9999-4999-8999-999999999999', roles: ['CONTROL_ROOM_OPERATOR'] as const };

function makeIncident(overrides: Partial<IncidentRecord> = {}): IncidentRecord {
  return {
    id: INC_ID,
    incidentCode: 'INC-2026-AAA111',
    incidentType: 'ROAD_TRAFFIC_ACCIDENT',
    severityLevel: 'CRITICAL',
    status: 'REPORTED',
    latitude: 12.9716,
    longitude: 77.5946,
    addressSummary: 'Demo Junction',
    landmark: null,
    callerSummary: null,
    patientCount: 1,
    patientAgeGroup: 'ADULT',
    patientSexCode: 'UNKNOWN',
    selectedHospitalId: null,
    selectedReferralId: null,
    destinationSelectedBy: null,
    destinationSelectedAt: null,
    destinationSelectionRationale: null,
    createdBy: ACTOR.id,
    isSimulated: true,
    closedAt: null,
    cancelledReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeAmbulance(overrides: Partial<AmbulanceRecord> = {}): AmbulanceRecord {
  return {
    id: AMB_1,
    vehicleNumber: 'SIM-KA-01-0001',
    callSign: 'SIM-AMB-01',
    ambulanceType: 'ALS',
    homeStationName: 'Central Station',
    homeLatitude: 12.97,
    homeLongitude: 77.6,
    status: 'AVAILABLE',
    isActive: true,
    isSimulated: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeAssignment(overrides: Partial<AmbulanceAssignmentRecord> = {}): AmbulanceAssignmentRecord {
  return {
    id: ASGN_1,
    incidentId: INC_ID,
    ambulanceId: AMB_1,
    isPrimary: true,
    status: 'ASSIGNED',
    assignedBy: ACTOR.id,
    assignedAt: new Date().toISOString(),
    acceptedAt: null,
    enRouteToSceneAt: null,
    onSceneAt: null,
    transportingAt: null,
    arrivedAtHospitalAt: null,
    handoverCompletedAt: null,
    completedAt: null,
    cancelledReason: null,
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeMockPool() {
  const client = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [] }),
  } as unknown as Pool;
  return { pool, client };
}

describe('Incident & assignment schemas and transition matrices', () => {
  it('validates incident coordinates and requires reason on cancellation', () => {
    expect(
      createIncidentBodySchema.safeParse({
        incidentType: 'TRAUMA',
        severityLevel: 'HIGH',
        latitude: 95, // invalid
        longitude: 77.59,
        addressSummary: 'Bad coord',
      }).success,
    ).toBe(false);

    expect(
      updateIncidentStatusBodySchema.safeParse({ status: 'CANCELLED' }).success,
    ).toBe(false);

    expect(
      updateIncidentStatusBodySchema.safeParse({
        status: 'CANCELLED',
        reason: 'Duplicate report',
      }).success,
    ).toBe(true);

    expect(
      assignAmbulanceBodySchema.safeParse({ ambulanceId: 'not-a-uuid' }).success,
    ).toBe(false);

    expect(
      reassignAmbulanceBodySchema.safeParse({
        newAmbulanceId: AMB_2,
        reason: '',
      }).success,
    ).toBe(false);
  });

  it('enforces valid and invalid incident/assignment state transitions', () => {
    expect(isIncidentTransitionAllowed('REPORTED', 'AMBULANCE_ASSIGNED')).toBe(true);
    expect(isIncidentTransitionAllowed('REPORTED', 'CLOSED')).toBe(false);
    expect(isIncidentTransitionAllowed('EN_ROUTE_TO_HOSPITAL', 'COORDINATING_DESTINATION')).toBe(true);
    expect(isIncidentTransitionAllowed('CLOSED', 'ON_SCENE')).toBe(false);

    expect(isAssignmentTransitionAllowed('ASSIGNED', 'EN_ROUTE_TO_SCENE')).toBe(true);
    expect(isAssignmentTransitionAllowed('COMPLETED', 'ON_SCENE')).toBe(false);
    expect(isAssignmentTransitionAllowed('REASSIGNED', 'ACCEPTED')).toBe(false);
  });
});

describe('IncidentsService transactions & conflict prevention', () => {
  it('assigns an AVAILABLE ambulance and transitions REPORTED incident to AMBULANCE_ASSIGNED', async () => {
    const { pool, client } = makeMockPool();
    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident()),
      findActiveAssignmentByAmbulance: vi.fn().mockResolvedValue(null),
      findActivePrimaryAssignment: vi.fn().mockResolvedValue(null),
      insertAssignment: vi.fn().mockResolvedValue(makeAssignment()),
      updateStatus: vi.fn().mockResolvedValue(makeIncident({ status: 'AMBULANCE_ASSIGNED' })),
      insertStatusHistory: vi.fn().mockResolvedValue(undefined),
    } as unknown as IncidentsRepository;

    const ambulancesRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeAmbulance()),
      updateStatus: vi.fn().mockResolvedValue(undefined),
    } as unknown as AmbulancesRepository;

    const auditService = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      ambulancesRepo,
      {} as UsersRepository,
      auditService,
    );

    const assigned = await service.assignAmbulance(
      INC_ID,
      { ambulanceId: AMB_1, isPrimary: true },
      { id: ACTOR.id, roles: [...ACTOR.roles] },
    );

    expect(assigned.ambulanceId).toBe(AMB_1);
    expect(ambulancesRepo.updateStatus).toHaveBeenCalledWith(AMB_1, 'ASSIGNED', client);
    expect(incidentsRepo.updateStatus).toHaveBeenCalledWith(INC_ID, 'AMBULANCE_ASSIGNED', null, client);
    expect(client.query).toHaveBeenCalledWith('BEGIN');
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('blocks assigning a busy ambulance and rolls back transaction', async () => {
    const { pool, client } = makeMockPool();
    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident()),
    } as unknown as IncidentsRepository;
    const ambulancesRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeAmbulance({ status: 'ON_SCENE' })),
    } as unknown as AmbulancesRepository;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      ambulancesRepo,
      {} as UsersRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.assignAmbulance(
        INC_ID,
        { ambulanceId: AMB_1, isPrimary: true },
        { id: ACTOR.id, roles: [...ACTOR.roles] },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'AMBULANCE_UNAVAILABLE' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('blocks duplicate primary assignment on the same incident', async () => {
    const { pool, client } = makeMockPool();
    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident({ status: 'AMBULANCE_ASSIGNED' })),
      findActiveAssignmentByAmbulance: vi.fn().mockResolvedValue(null),
      findActivePrimaryAssignment: vi.fn().mockResolvedValue(makeAssignment()),
    } as unknown as IncidentsRepository;
    const ambulancesRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeAmbulance({ id: AMB_2, callSign: 'SIM-AMB-02' })),
    } as unknown as AmbulancesRepository;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      ambulancesRepo,
      {} as UsersRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.assignAmbulance(
        INC_ID,
        { ambulanceId: AMB_2, isPrimary: true },
        { id: ACTOR.id, roles: [...ACTOR.roles] },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PRIMARY_ASSIGNMENT_EXISTS' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('maps PostgreSQL unique violation (23505) to 409 ASSIGNMENT_CONFLICT', async () => {
    const { pool, client } = makeMockPool();
    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident()),
      findActiveAssignmentByAmbulance: vi.fn().mockResolvedValue(null),
      findActivePrimaryAssignment: vi.fn().mockResolvedValue(null),
      insertAssignment: vi.fn().mockRejectedValue(Object.assign(new Error('dup'), { code: '23505' })),
    } as unknown as IncidentsRepository;
    const ambulancesRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeAmbulance()),
    } as unknown as AmbulancesRepository;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      ambulancesRepo,
      {} as UsersRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.assignAmbulance(
        INC_ID,
        { ambulanceId: AMB_1, isPrimary: true },
        { id: ACTOR.id, roles: [...ACTOR.roles] },
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'ASSIGNMENT_CONFLICT' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('reassigns ambulance atomically, marking previous REASSIGNED and freeing old unit', async () => {
    const { pool, client } = makeMockPool();
    const previous = makeAssignment({ id: ASGN_1, ambulanceId: AMB_1, status: 'EN_ROUTE_TO_SCENE' });
    const updatedPrev = makeAssignment({
      ...previous,
      status: 'REASSIGNED',
      cancelledReason: 'Closer ALS unit available',
    });
    const nextAsgn = makeAssignment({ id: ASGN_2, ambulanceId: AMB_2, status: 'ASSIGNED' });

    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident({ status: 'EN_ROUTE_TO_SCENE' })),
      findActivePrimaryAssignment: vi.fn().mockResolvedValue(previous),
      findActiveAssignmentByAmbulance: vi.fn().mockResolvedValue(null),
      updateAssignmentStatus: vi.fn().mockResolvedValue(updatedPrev),
      insertAssignment: vi.fn().mockResolvedValue(nextAsgn),
    } as unknown as IncidentsRepository;

    const ambulancesRepo = {
      findByIdForUpdate: vi.fn().mockImplementation((id: string) =>
        Promise.resolve(
          id === AMB_1
            ? makeAmbulance({ id: AMB_1, status: 'EN_ROUTE_TO_SCENE' })
            : makeAmbulance({ id: AMB_2, callSign: 'SIM-AMB-02', status: 'AVAILABLE' }),
        ),
      ),
      updateStatus: vi.fn().mockResolvedValue(undefined),
    } as unknown as AmbulancesRepository;

    const auditService = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      ambulancesRepo,
      {} as UsersRepository,
      auditService,
    );

    const result = await service.reassignAmbulance(
      INC_ID,
      { newAmbulanceId: AMB_2, reason: 'Closer ALS unit available' },
      { id: ACTOR.id, roles: [...ACTOR.roles] },
    );

    expect(result.previousAssignment?.status).toBe('REASSIGNED');
    expect(result.newAssignment.ambulanceId).toBe(AMB_2);
    expect(ambulancesRepo.updateStatus).toHaveBeenCalledWith(AMB_1, 'AVAILABLE', client);
    expect(ambulancesRepo.updateStatus).toHaveBeenCalledWith(AMB_2, 'ASSIGNED', client);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('blocks reassignment to the same currently assigned ambulance', async () => {
    const { pool, client } = makeMockPool();
    const incidentsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue(makeIncident({ status: 'AMBULANCE_ASSIGNED' })),
      findActivePrimaryAssignment: vi.fn().mockResolvedValue(makeAssignment({ ambulanceId: AMB_1 })),
    } as unknown as IncidentsRepository;

    const service = new IncidentsService(
      pool,
      incidentsRepo,
      {} as AmbulancesRepository,
      {} as UsersRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.reassignAmbulance(
        INC_ID,
        { newAmbulanceId: AMB_1, reason: 'No change' },
        { id: ACTOR.id, roles: [...ACTOR.roles] },
      ),
    ).rejects.toMatchObject({ statusCode: 400, code: 'SAME_AMBULANCE_REASSIGNMENT' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });
});
