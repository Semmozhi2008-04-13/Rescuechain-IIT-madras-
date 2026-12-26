
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '../config/env';
import { createDbPool } from './pool';
import {
  getAppliedMigrations,
  loadMigrations,
  rollbackMigrations,
  runMigrationsUp,
} from './migrate';

type CliAction = 'up' | 'down' | 'down:all' | 'status' | 'seed' | 'reset';

async function runSeed(
  pool: ReturnType<typeof createDbPool>,
): Promise<void> {
  const seedFile = path.resolve(
    __dirname,
    '../../seeds/001_synthetic_prototype_data.sql',
  );

  const sql = await readFile(seedFile, 'utf8');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');

    process.stdout.write(
      'Synthetic prototype seed applied successfully.\n',
    );
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const env = getEnv();
  const action = (process.argv[2] ?? 'status') as CliAction;

  const pool = createDbPool(env);

  try {
    if (action === 'up') {
      const applied = await runMigrationsUp(pool);

      process.stdout.write(
        applied.length > 0
          ? `Applied ${applied.length} migration(s):\n${applied.map((v) => `  + ${v}`).join('\n')}\n`
          : 'No pending migrations.\n',
      );
      return;
    }

    if (action === 'down') {
      const rolled = await rollbackMigrations(pool, { steps: 1 });

      process.stdout.write(
        rolled.length > 0
          ? `Rolled back:\n${rolled.map((v) => `  - ${v}`).join('\n')}\n`
          : 'No applied migrations to roll back.\n',
      );
      return;
    }

    if (action === 'down:all') {
      if (env.NODE_ENV === 'production') {
        throw new Error(
          'Refusing to run down:all in production environment.',
        );
      }

      const rolled = await rollbackMigrations(pool, { all: true });

      process.stdout.write(
        `Rolled back ${rolled.length} migration(s).\n`,
      );
      return;
    }

    if (action === 'status') {
      const available = await loadMigrations();
      const applied = await getAppliedMigrations(pool);
      const appliedSet = new Set(applied.map((a) => a.version));

      for (const migration of available) {
        const state = appliedSet.has(migration.version)
          ? 'APPLIED'
          : 'PENDING';

        process.stdout.write(`[${state}] ${migration.version}\n`);
      }
      return;
    }

    if (action === 'seed') {
      if (env.NODE_ENV === 'production') {
        throw new Error(
          'Refusing to run synthetic seed in production environment.',
        );
      }

      await runSeed(pool);
      return;
    }

    if (action === 'reset') {
      if (env.NODE_ENV === 'production') {
        throw new Error(
          'Refusing to reset database in production environment.',
        );
      }

      await rollbackMigrations(pool, { all: true });

      const applied = await runMigrationsUp(pool);

      await runSeed(pool);

      process.stdout.write(
        `Reset complete. Re-applied ${applied.length} migration(s) and seeded.\n`,
      );
      return;
    }

    throw new Error(
      `Unknown action "${action}". Use: up | down | down:all | status | seed | reset`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
