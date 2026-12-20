import { Pool, type PoolClient, type PoolConfig } from 'pg';
import type { Logger } from 'pino';
import type { AppEnv } from '../config/env';

export interface DatabaseHealthStatus {
  ok: boolean;
  latencyMs: number;
  postgisAvailable: boolean;
  postgisVersion: string | null;
  error?: string;
}

export function createPoolConfig(env: AppEnv): PoolConfig {
  return {
    connectionString: env.DATABASE_URL,
    min: env.DB_POOL_MIN,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: env.DB_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: env.DB_CONNECTION_TIMEOUT_MS,
    ssl: env.DB_SSL ? { rejectUnauthorized: true } : false,
  };
}

export function createDbPool(env: AppEnv, logger?: Logger): Pool {
  const pool = new Pool(createPoolConfig(env));

  pool.on('error', (error) => {
    logger?.error(
      { err: { name: error.name, message: error.message } },
      'Unexpected error on idle PostgreSQL client',
    );
  });

  return pool;
}

function sanitizeDbErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code?: unknown }).code ?? '');
    if (code === 'ECONNREFUSED') return 'Database connection refused';
    if (code === 'ENOTFOUND') return 'Database host not found';
    if (code === 'ETIMEDOUT') return 'Database connection timed out';
    if (code === '28P01') return 'Database authentication failed';
    if (code === '3D000') return 'Target database does not exist';
    if (code === '42883') return 'PostGIS extension is not installed';
  }
  return 'Database connectivity check failed';
}

export async function checkDatabaseConnection(
  pool: Pick<Pool, 'query'>,
): Promise<DatabaseHealthStatus> {
  const start = Date.now();
  try {
    await pool.query('SELECT 1');

    let postgisAvailable = false;
    let postgisVersion: string | null = null;

    try {
      const result = await pool.query<{ version: string }>('SELECT PostGIS_Version() AS version');
      const version = result.rows[0]?.version ?? null;
      if (version) {
        postgisAvailable = true;
        postgisVersion = version;
      }
    } catch {
      // PostGIS may not yet be installed; keep connectivity status clear without failing SELECT 1 info
      postgisAvailable = false;
      postgisVersion = null;
    }

    return {
      ok: true,
      latencyMs: Date.now() - start,
      postgisAvailable,
      postgisVersion,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      postgisAvailable: false,
      postgisVersion: null,
      error: sanitizeDbErrorMessage(error),
    };
  }
}

export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDbPool(pool: Pool): Promise<void> {
  await pool.end();
}
