import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import type { DatabaseHealthStatus } from '../src/db/pool';
import { makeParsedTestEnv } from './helpers/testEnv';

function buildTestApp(dbStatus?: DatabaseHealthStatus) {
  const env = makeParsedTestEnv();
  const logger = createLogger(env);
  const dbPool = { query: vi.fn() };
  const checkDb = dbStatus ? vi.fn().mockResolvedValue(dbStatus) : undefined;
  return createApp({ env, logger, dbPool, checkDb });
}

describe('Health endpoints, security headers, CORS & request ID', () => {
  it('GET /api/v1/health returns liveness envelope with X-Request-Id and Helmet headers', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.service).toBe('rescuechain-backend');
    expect(res.body.requestId).toBeTruthy();
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('preserves a valid incoming UUID X-Request-Id header', async () => {
    const app = buildTestApp();
    const customId = '11111111-2222-4333-8444-555555555555';
    const res = await request(app)
      .get('/api/v1/health/live')
      .set('X-Request-Id', customId);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe(customId);
    expect(res.body.requestId).toBe(customId);
  });

  it('GET /api/v1/health/ready returns 200 when PostgreSQL and PostGIS are healthy', async () => {
    const app = buildTestApp({
      ok: true,
      latencyMs: 4,
      postgisAvailable: true,
      postgisVersion: '3.5',
    });

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ready');
    expect(res.body.data.database.postgisAvailable).toBe(true);
  });

  it('GET /api/v1/health/ready returns 503 degraded when PostGIS is unavailable', async () => {
    const app = buildTestApp({
      ok: true,
      latencyMs: 4,
      postgisAvailable: false,
      postgisVersion: null,
    });

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('degraded');
    expect(res.body.data.database.ok).toBe(true);
    expect(res.body.data.database.postgisAvailable).toBe(false);
  });

  it('GET /api/v1/health/ready returns 503 not_ready when PostgreSQL is down', async () => {
    const app = buildTestApp({
      ok: false,
      latencyMs: 12,
      postgisAvailable: false,
      postgisVersion: null,
      error: 'Database connection refused',
    });

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.data.status).toBe('not_ready');
    expect(res.body.data.database.error).toBe('Database connection refused');
  });

  it('allows configured CORS origin and rejects disallowed origin', async () => {
    const app = buildTestApp();

    const allowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'http://localhost:3000');
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example');
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('CORS_ORIGIN_DENIED');
  });
});
