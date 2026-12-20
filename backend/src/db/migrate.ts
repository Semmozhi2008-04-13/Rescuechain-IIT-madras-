import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

export interface MigrationFile {
  version: string;
  upPath: string;
  downPath: string;
  upSql: string;
  downSql: string;
  checksum: string;
}

export interface AppliedMigration {
  version: string;
  checksum: string;
  applied_at: string;
}

const MIGRATION_FILE_PATTERN = /^(\d{3}_[a-z0-9_]+)\.up\.sql$/i;

export function getDefaultMigrationsDir(): string {
  return path.resolve(__dirname, '../../migrations');
}

export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function ensureSchemaMigrationsTable(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

export async function loadMigrations(migrationsDir = getDefaultMigrationsDir()): Promise<MigrationFile[]> {
  const entries = await readdir(migrationsDir);
  const upFiles = entries
    .filter((file) => MIGRATION_FILE_PATTERN.test(file))
    .sort((a, b) => a.localeCompare(b));

  const migrations: MigrationFile[] = [];

  for (const upFile of upFiles) {
    const match = MIGRATION_FILE_PATTERN.exec(upFile);
    if (!match?.[1]) continue;

    const version = match[1];
    const upPath = path.join(migrationsDir, upFile);
    const downPath = path.join(migrationsDir, `${version}.down.sql`);

    const upSql = await readFile(upPath, 'utf8');
    const downSql = await readFile(downPath, 'utf8');

    migrations.push({
      version,
      upPath,
      downPath,
      upSql,
      downSql,
      checksum: sha256(upSql),
    });
  }

  return migrations;
}

export async function getAppliedMigrations(pool: Pool): Promise<AppliedMigration[]> {
  await ensureSchemaMigrationsTable(pool);
  const result = await pool.query<AppliedMigration>(
    'SELECT version, checksum, applied_at::text FROM schema_migrations ORDER BY version ASC',
  );
  return result.rows;
}

export async function runMigrationsUp(
  pool: Pool,
  migrationsDir = getDefaultMigrationsDir(),
): Promise<string[]> {
  await ensureSchemaMigrationsTable(pool);
  const all = await loadMigrations(migrationsDir);
  const applied = await getAppliedMigrations(pool);
  const appliedMap = new Map(applied.map((row) => [row.version, row.checksum]));

  // Detect edited already-applied migrations to protect database history integrity.
  for (const migration of all) {
    const existingChecksum = appliedMap.get(migration.version);
    if (existingChecksum && existingChecksum !== migration.checksum) {
      throw new Error(
        `Migration checksum mismatch for ${migration.version}. Never edit already-applied migrations; add a new migration instead.`,
      );
    }
  }

  const newlyApplied: string[] = [];

  for (const migration of all) {
    if (appliedMap.has(migration.version)) {
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration.upSql);
      await client.query(
        'INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)',
        [migration.version, migration.checksum],
      );
      await client.query('COMMIT');
      newlyApplied.push(migration.version);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(
        `Failed to apply migration ${migration.version}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      client.release();
    }
  }

  return newlyApplied;
}

export async function rollbackMigrations(
  pool: Pool,
  options: { steps?: number; all?: boolean; migrationsDir?: string } = {},
): Promise<string[]> {
  const migrationsDir = options.migrationsDir ?? getDefaultMigrationsDir();
  await ensureSchemaMigrationsTable(pool);
  const allMigrations = await loadMigrations(migrationsDir);
  const byVersion = new Map(allMigrations.map((m) => [m.version, m]));

  const applied = await getAppliedMigrations(pool);
  if (applied.length === 0) {
    return [];
  }

  const targetCount = options.all ? applied.length : Math.max(1, options.steps ?? 1);
  const toRollback = [...applied].reverse().slice(0, targetCount);
  const rolledBack: string[] = [];

  for (const row of toRollback) {
    const migration = byVersion.get(row.version);
    if (!migration) {
      throw new Error(`Missing down migration file for applied version: ${row.version}`);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(migration.downSql);
      await client.query('DELETE FROM schema_migrations WHERE version = $1', [row.version]);
      await client.query('COMMIT');
      rolledBack.push(row.version);
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(
        `Failed to roll back migration ${row.version}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      client.release();
    }
  }

  return rolledBack;
}
