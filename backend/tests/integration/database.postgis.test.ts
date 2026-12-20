import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rollbackMigrations, runMigrationsUp } from '../../src/db/migrate';
import { withTransaction } from '../../src/db/pool';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeDb = testDatabaseUrl ? describe : describe.skip;

describeDb('PostgreSQL + PostGIS database integration', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl });
    await rollbackMigrations(pool, { all: true });
    await runMigrationsUp(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('executes migration rollback and re-apply cleanly on clean schema', async () => {
    const rolled = await rollbackMigrations(pool, { steps: 1 });
    expect(rolled).toEqual(['011_reference_data_and_immutability_triggers']);

    const reapplied = await runMigrationsUp(pool);
    expect(reapplied).toEqual(['011_reference_data_and_immutability_triggers']);

    // Idempotent second run applies nothing
    const secondRun = await runMigrationsUp(pool);
    expect(secondRun).toEqual([]);

    // Apply synthetic seed after clean migration lifecycle check
    const seedPath = path.resolve(__dirname, '../../seeds/001_synthetic_prototype_data.sql');
    const seedSql = await readFile(seedPath, 'utf8');
    await pool.query(seedSql);
  });

  it('verifies PostGIS extension and GIST spatial indexes exist', async () => {
    const ext = await pool.query<{ version: string }>('SELECT PostGIS_Version() AS version');
    expect(ext.rows[0]?.version).toBeTruthy();

    const gistIndexes = await pool.query<{ indexname: string }>(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public' AND indexdef ILIKE '%USING gist%'
    `);

    const names = gistIndexes.rows.map((r) => r.indexname);
    expect(names).toEqual(
      expect.arrayContaining([
        'idx_hospitals_location_gist',
        'idx_incidents_location_gist',
        'idx_ambulance_current_locations_gist',
        'idx_amb_loc_history_location_gist',
        'idx_route_estimates_origin_gist',
        'idx_road_hazards_location_gist',
      ]),
    );
  });

  it('discovers nearby hospitals using ST_DWithin and (longitude, latitude) order', async () => {
    // Scene near SIM-HOSP-01 (77.5946, 12.9716) — Eastfield Clinic (77.6150, 12.9750) is ~2.2 km away
    const nearby = await pool.query<{ code: string; distance_m: string }>(`
      SELECT
        h.code,
        ROUND(ST_Distance(h.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography)::numeric, 2) AS distance_m
      FROM hospitals h
      WHERE ST_DWithin(h.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
      ORDER BY distance_m ASC
    `, [77.5950, 12.9718, 3000]);

    expect(nearby.rows.map((r) => r.code)).toEqual(['SIM-HOSP-01', 'SIM-HOSP-03']);
    expect(Number(nearby.rows[0]?.distance_m)).toBeLessThan(200);
  });

  it('filters hospitals by mandatory capability while excluding closer unequipped hospital', async () => {
    // SIM-HOSP-03 is closer (~2.2 km) but lacks CATH_LAB; SIM-HOSP-02 (~4.5 km) has CATH_LAB.
    const matched = await pool.query<{ code: string }>(`
      SELECT h.code
      FROM hospitals h
      JOIN hospital_capabilities hc ON hc.hospital_id = h.id AND hc.is_listed_active = TRUE
      JOIN clinical_capabilities cc ON cc.id = hc.capability_id
      WHERE cc.code = 'CATH_LAB'
        AND ST_DWithin(h.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, 10000)
    `, [77.6100, 12.9740]);

    expect(matched.rows.map((r) => r.code)).toEqual(['SIM-HOSP-02']);
  });

  it('enforces foreign keys, partial unique indexes, transfer checks, and transaction rollback', async () => {
    const userRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'control@demo.rescuechain.local'`,
    );
    const paramedicRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = 'paramedic@demo.rescuechain.local'`,
    );
    const ambRes = await pool.query<{ id: string }>(
      `SELECT id FROM ambulances WHERE call_sign = 'SIM-AMB-01'`,
    );
    const hosp1Res = await pool.query<{ id: string }>(
      `SELECT id FROM hospitals WHERE code = 'SIM-HOSP-01'`,
    );

    const controlUserId = userRes.rows[0]!.id;
    const paramedicId = paramedicRes.rows[0]!.id;
    const ambulanceId = ambRes.rows[0]!.id;
    const hospitalId = hosp1Res.rows[0]!.id;

    // 1. Create incident + status history atomically
    const incRes = await pool.query<{ id: string }>(`
      INSERT INTO incidents (
        incident_code, incident_type, severity_level, location, address_summary, created_by, is_simulated
      )
      VALUES (
        'TEST-INC-001', 'TRAUMA', 'CRITICAL',
        ST_SetSRID(ST_MakePoint(77.5950, 12.9718), 4326)::geography,
        'Synthetic Test Junction', $1, TRUE
      )
      RETURNING id
    `, [controlUserId]);
    const incidentId = incRes.rows[0]!.id;

    await pool.query(`
      INSERT INTO incident_status_history (incident_id, from_status, to_status, changed_by)
      VALUES ($1, NULL, 'REPORTED', $2)
    `, [incidentId, controlUserId]);

    // 2. Partial unique index blocks double-assigning the same ambulance
    await pool.query(`
      INSERT INTO ambulance_assignments (incident_id, ambulance_id, is_primary, assigned_by)
      VALUES ($1, $2, TRUE, $3)
    `, [incidentId, ambulanceId, controlUserId]);

    await expect(
      pool.query(`
        INSERT INTO ambulance_assignments (incident_id, ambulance_id, is_primary, assigned_by)
        VALUES ($1, $2, FALSE, $3)
      `, [incidentId, ambulanceId, controlUserId]),
    ).rejects.toMatchObject({ code: '23505' });

    // 3. Append-only immutability trigger blocks UPDATE/DELETE on incident_status_history
    await expect(
      pool.query(`UPDATE incident_status_history SET reason = 'tampered' WHERE incident_id = $1`, [incidentId]),
    ).rejects.toMatchObject({ code: '55000' });

    // 4. Incident-specific verification is append-only
    const verRes = await pool.query<{ id: string }>(`
      INSERT INTO hospital_readiness_verifications (
        incident_id, hospital_id, verified_by, source_type, is_simulated, response_status, contact_notes
      )
      VALUES ($1, $2, $3, 'SIMULATED_RESPONSE', TRUE, 'CONFIRMED_READY', 'Synthetic check')
      RETURNING id
    `, [incidentId, hospitalId, controlUserId]);

    await expect(
      pool.query(`DELETE FROM hospital_readiness_verifications WHERE id = $1`, [verRes.rows[0]!.id]),
    ).rejects.toMatchObject({ code: '55000' });

    // 5. Clinical requirement version uniqueness
    await pool.query(`
      INSERT INTO incident_clinical_requirements (
        incident_id, version_number, is_current, authored_by, author_role_code
      )
      VALUES ($1, 1, TRUE, $2, 'MEDICAL_STAFF')
    `, [incidentId, paramedicId]);

    await expect(
      pool.query(`
        INSERT INTO incident_clinical_requirements (
          incident_id, version_number, is_current, authored_by, author_role_code
        )
        VALUES ($1, 2, TRUE, $2, 'MEDICAL_STAFF')
      `, [incidentId, paramedicId]),
    ).rejects.toMatchObject({ code: '23505' });

    // 6. Transaction rollback leaves zero partial writes
    await expect(
      withTransaction(pool, async (client) => {
        await client.query(`
          INSERT INTO incidents (
            incident_code, incident_type, severity_level, location, address_summary, created_by, is_simulated
          )
          VALUES (
            'TEST-ROLLBACK-INC', 'CARDIAC', 'HIGH',
            ST_SetSRID(ST_MakePoint(77.5900, 12.9700), 4326)::geography,
            'Rollback Test', $1, TRUE
          )
        `, [controlUserId]);
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    const rolledBackCheck = await pool.query(
      `SELECT 1 FROM incidents WHERE incident_code = 'TEST-ROLLBACK-INC'`,
    );
    expect(rolledBackCheck.rowCount).toBe(0);

    // 7. Transfer record CHECK constraint blocks INTER_HOSPITAL without from_hospital_id
    const refRes = await pool.query<{ id: string }>(`
      INSERT INTO referrals (referral_code, incident_id, hospital_id, initiated_by, status)
      VALUES ('TEST-REF-001', $1, $2, $3, 'ACCEPTED')
      RETURNING id
    `, [incidentId, hospitalId, controlUserId]);

    await expect(
      pool.query(`
        INSERT INTO transfer_records (
          transfer_code, incident_id, referral_id, to_hospital_id, transfer_type, initiated_by
        )
        VALUES ('TEST-TRF-BAD', $1, $2, $3, 'INTER_HOSPITAL', $4)
      `, [incidentId, refRes.rows[0]!.id, hospitalId, controlUserId]),
    ).rejects.toMatchObject({ code: '23514' });

    // 8. Road hazard spatial lookup works
    const hazards = await pool.query<{ hazard_code: string }>(`
      SELECT hazard_code
      FROM road_hazards
      WHERE status = 'ACTIVE'
        AND ST_DWithin(location, ST_SetSRID(ST_MakePoint(77.6050, 12.9730), 4326)::geography, 500)
    `);
    expect(hazards.rows.map((r) => r.hazard_code)).toContain('SIM-HZD-001');
  });
});
