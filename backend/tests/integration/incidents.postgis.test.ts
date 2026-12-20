import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rollbackMigrations, runMigrationsUp } from '../../src/db/migrate';
import { AmbulancesRepository } from '../../src/modules/ambulances/ambulances.repository';
import { AuditRepository } from '../../src/modules/audit/audit.repository';
import { AuditService } from '../../src/modules/audit/audit.service';
import { IncidentsRepository } from '../../src/modules/incidents/incidents.repository';
import { IncidentsService } from '../../src/modules/incidents/incidents.service';
import { UsersRepository } from '../../src/modules/users/users.repository';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

describeDb('Incidents & Ambulances PostgreSQL/PostGIS integration', () => {
  let pool: Pool;
  let incidentsService: IncidentsService;
  let ambulancesRepo: AmbulancesRepository;
  let controlActor: { id: string; roles: ['CONTROL_ROOM_OPERATOR'] };
  let amb1Id: string;
  let amb2Id: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl });
    await rollbackMigrations(pool, { all: true });
    await runMigrationsUp(pool);

    const seedPath = path.resolve(__dirname, '../../seeds/001_synthetic_prototype_data.sql');
    await pool.query(await readFile(seedPath, 'utf8'));

    ambulancesRepo = new AmbulancesRepository(pool);
    const incidentsRepo = new IncidentsRepository(pool);
    const usersRepo = new UsersRepository(pool);
    const auditService = new AuditService(new AuditRepository(pool));
    incidentsService = new IncidentsService(pool, incidentsRepo, ambulancesRepo, usersRepo, auditService);

    const controlRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'control@demo.rescuechain.local'`,
    );
    controlActor = { id: controlRes.rows[0]!.id, roles: ['CONTROL_ROOM_OPERATOR'] };

    const ambRes = await pool.query<{ id: string; call_sign: string }>(
      `SELECT id, call_sign FROM ambulances WHERE call_sign IN ('SIM-AMB-01', 'SIM-AMB-02') ORDER BY call_sign ASC`,
    );
    amb1Id = ambRes.rows[0]!.id;
    amb2Id = ambRes.rows[1]!.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('prevents conflicting concurrent assignments to the same ambulance', async () => {
    const incA = await incidentsService.createIncident(
      {
        incidentType: 'TRAUMA',
        severityLevel: 'CRITICAL',
        latitude: 12.9716,
        longitude: 77.5946,
        addressSummary: 'Race Test Site A',
        isSimulated: true,
      },
      controlActor,
    );

    const incB = await incidentsService.createIncident(
      {
        incidentType: 'CARDIAC',
        severityLevel: 'HIGH',
        latitude: 12.9800,
        longitude: 77.6000,
        addressSummary: 'Race Test Site B',
        isSimulated: true,
      },
      controlActor,
    );

    const results = await Promise.allSettled([
      incidentsService.assignAmbulance(incA.id, { ambulanceId: amb1Id, isPrimary: true }, controlActor),
      incidentsService.assignAmbulance(incB.id, { ambulanceId: amb1Id, isPrimary: true }, controlActor),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Ensure assigned ambulance is no longer in available list
    const available = await ambulancesRepo.listAvailable();
    expect(available.some((a) => a.id === amb1Id)).toBe(false);
    expect(available.some((a) => a.id === amb2Id)).toBe(true);

    // Reassign winning incident to amb2 and verify assignment history retains REASSIGNED row
    const winningIncidentId =
      results[0]!.status === 'fulfilled' ? incA.id : incB.id;

    const swapped = await incidentsService.reassignAmbulance(
      winningIncidentId,
      { newAmbulanceId: amb2Id, reason: 'Mechanical precaution check' },
      controlActor,
    );

    expect(swapped.previousAssignment?.status).toBe('REASSIGNED');
    expect(swapped.newAssignment.ambulanceId).toBe(amb2Id);

    const history = await incidentsService.getAssignmentHistory(winningIncidentId);
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.status).sort()).toEqual(['ASSIGNED', 'REASSIGNED']);

    // Old ambulance returns to available pool
    const availableAfterSwap = await ambulancesRepo.listAvailable();
    expect(availableAfterSwap.some((a) => a.id === amb1Id)).toBe(true);
    expect(availableAfterSwap.some((a) => a.id === amb2Id)).toBe(false);
  });
});
