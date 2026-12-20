import { describe, expect, it } from 'vitest';
import { loadMigrations } from '../src/db/migrate';

describe('SQL migrations structure validation', () => {
  it('loads ordered migrations with paired up/down SQL files', async () => {
    const migrations = await loadMigrations();
    expect(migrations.length).toBe(11);

    const versions = migrations.map((m) => m.version);
    expect(versions).toEqual([
      '001_extensions_and_helpers',
      '002_hospitals_and_clinical_catalog',
      '003_identity_rbac_config_audit',
      '004_hospital_details',
      '005_ambulances_and_roster',
      '006_incidents_and_assignments',
      '007_clinical_requirements',
      '008_routing_verifications_recommendations',
      '009_referrals_and_cross_fks',
      '010_transfers_and_road_hazards',
      '011_reference_data_and_immutability_triggers',
    ]);

    for (const migration of migrations) {
      expect(migration.upSql.trim().length).toBeGreaterThan(20);
      expect(migration.downSql.trim().length).toBeGreaterThan(20);
      expect(migration.checksum).toMatch(/^[a-f0-9]{64}$/);
      expect(migration.upSql.toUpperCase()).not.toContain('DROP DATABASE');
      expect(migration.downSql.toUpperCase()).not.toContain('DROP DATABASE');
    }
  });
});
