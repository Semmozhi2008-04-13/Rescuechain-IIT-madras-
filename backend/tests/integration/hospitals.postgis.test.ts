import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rollbackMigrations, runMigrationsUp } from '../../src/db/migrate';
import { AuditRepository } from '../../src/modules/audit/audit.repository';
import { AuditService } from '../../src/modules/audit/audit.service';
import { HospitalsRepository } from '../../src/modules/hospitals/hospitals.repository';
import { HospitalsService } from '../../src/modules/hospitals/hospitals.service';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

describeDb('Hospitals PostGIS geospatial discovery & capability filtering', () => {
  let pool: Pool;
  let service: HospitalsService;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl });
    await rollbackMigrations(pool, { all: true });
    await runMigrationsUp(pool);

    const seedPath = path.resolve(__dirname, '../../seeds/001_synthetic_prototype_data.sql');
    await pool.query(await readFile(seedPath, 'utf8'));

    const repo = new HospitalsRepository(pool);
    const audit = new AuditService(new AuditRepository(pool));
    service = new HospitalsService(pool, repo, audit);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('excludes far-east hospital outside 8 km radius and verifies lng/lat order', async () => {
    // Near Central City (12.9716, 77.5946). SIM-HOSP-06 (77.7200, 12.9700) is ~13.6 km away.
    const result = await service.discoverNearby({
      lat: 12.9716,
      lng: 77.5946,
      radiusMeters: 8_000,
      mandatoryCapabilities: [],
      preferredCapabilities: [],
    });

    const codes = result.eligible.map((item) => item.hospital.code);
    expect(codes).toContain('SIM-HOSP-01');
    expect(codes).toContain('SIM-HOSP-02');
    expect(codes).toContain('SIM-HOSP-03');
    expect(codes).not.toContain('SIM-HOSP-06');
    expect(result.eligible[0]!.hospital.code).toBe('SIM-HOSP-01');
    expect(result.eligible[0]!.straightLineDistanceMeters).toBeLessThan(100);
    expect(result.eligible[0]!.readinessNotice).toBe('NOT_VERIFIED_LIVE');
  });

  it('filters mandatory burn & pediatric capabilities accurately', async () => {
    const result = await service.discoverNearby({
      lat: 12.9716,
      lng: 77.5946,
      radiusMeters: 20_000,
      mandatoryCapabilities: ['BURN_UNIT', 'PICU'],
      preferredCapabilities: ['NICU'],
    });

    expect(result.eligible.map((e) => e.hospital.code)).toEqual(['SIM-HOSP-05']);
    expect(result.eligible[0]!.match.matchedPreferredCodes).toEqual(['NICU']);
    expect(result.excluded.length).toBeGreaterThanOrEqual(4);
  });

  it('never mixes persistent capabilities with incident-specific readiness verifications', async () => {
    const hospitals = await service.listHospitals({ page: 1, limit: 10, search: 'SIM-HOSP-01' });
    const detail = await service.getHospitalById(hospitals.rows[0]!.id);

    expect(detail.readinessNotice).toBe('NOT_VERIFIED_LIVE');
    expect(detail.capabilities.length).toBeGreaterThan(0);
    expect(detail.equipment.length).toBeGreaterThan(0);
    expect(detail.specialists.length).toBeGreaterThan(0);
  });
});
