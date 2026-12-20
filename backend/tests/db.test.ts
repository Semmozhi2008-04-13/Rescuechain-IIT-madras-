import { describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import {
  checkDatabaseConnection,
  createPoolConfig,
  withTransaction,
} from '../src/db/pool';
import { makeParsedTestEnv } from './helpers/testEnv';

describe('Database pool and connectivity check', () => {
  it('builds pg pool configuration from validated environment', () => {
    const config = createPoolConfig(
      makeParsedTestEnv({
        DB_POOL_MIN: 1,
        DB_POOL_MAX: 8,
        DB_SSL: true,
      }),
    );

    expect(config.min).toBe(1);
    expect(config.max).toBe(8);
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
    expect(config.connectionString).toContain('rescuechain_test');
  });

  it('reports ok and PostGIS version when both succeed', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [{ version: '3.5 USE_GEOS=1 USE_PROJ=1' }] });

    const status = await checkDatabaseConnection({ query } as unknown as Pick<Pool, 'query'>);

    expect(status.ok).toBe(true);
    expect(status.postgisAvailable).toBe(true);
    expect(status.postgisVersion).toBe('3.5 USE_GEOS=1 USE_PROJ=1');
    expect(status.error).toBeUndefined();
    expect(status.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reports ok with postgisAvailable=false when PostGIS is not installed', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockRejectedValueOnce(Object.assign(new Error('function postgis_version() does not exist'), { code: '42883' }));

    const status = await checkDatabaseConnection({ query } as unknown as Pick<Pool, 'query'>);

    expect(status.ok).toBe(true);
    expect(status.postgisAvailable).toBe(false);
    expect(status.postgisVersion).toBeNull();
  });

  it('sanitizes connection failures and never leaks credentials', async () => {
    const query = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(
          new Error('connect ECONNREFUSED postgresql://secretuser:supersecret@db:5432/prod'),
          { code: 'ECONNREFUSED' },
        ),
      );

    const status = await checkDatabaseConnection({ query } as unknown as Pick<Pool, 'query'>);

    expect(status.ok).toBe(false);
    expect(status.postgisAvailable).toBe(false);
    expect(status.error).toBe('Database connection refused');
    expect(status.error).not.toContain('supersecret');
    expect(status.error).not.toContain('secretuser');
  });

  it('commits transaction on success and releases client', async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    } as unknown as PoolClient;

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;

    const result = await withTransaction(pool, async (tx) => {
      await tx.query('SELECT 1');
      return 'done';
    });

    expect(result).toBe('done');
    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(2, 'SELECT 1');
    expect(client.query).toHaveBeenNthCalledWith(3, 'COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back transaction on error and releases client', async () => {
    const client = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    } as unknown as PoolClient;

    const pool = {
      connect: vi.fn().mockResolvedValue(client),
    } as unknown as Pool;

    await expect(
      withTransaction(pool, async () => {
        throw new Error('simulated failure');
      }),
    ).rejects.toThrow('simulated failure');

    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(2, 'ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
