import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app';
import { createLogger } from '../src/config/logger';
import { AppError } from '../src/errors/AppError';
import { validateRequest } from '../src/middleware/validate';
import { asyncHandler } from '../src/utils/asyncHandler';
import { sendSuccess } from '../src/utils/response';
import { makeParsedTestEnv } from './helpers/testEnv';

function buildAppWithTestRoutes(rateLimitMax = 100) {
  const env = makeParsedTestEnv({ RATE_LIMIT_MAX_REQUESTS: rateLimitMax });
  const logger = createLogger(env);

  return createApp({
    env,
    logger,
    dbPool: { query: vi.fn() },
    configureRoutes: (apiRouter) => {
      apiRouter.post(
        '/test/validate',
        validateRequest({
          body: z.object({
            latitude: z.number().min(-90).max(90),
            label: z.string().min(2),
          }),
        }),
        (req, res) => {
          sendSuccess(req, res, { accepted: req.body }, 200);
        },
      );

      apiRouter.get(
        '/test/app-error',
        asyncHandler(async () => {
          throw AppError.conflict('Ambulance is already assigned', 'AMBULANCE_UNAVAILABLE');
        }),
      );

      apiRouter.get(
        '/test/unexpected-error',
        asyncHandler(async () => {
          throw new Error('SELECT * FROM users WHERE secret_password = "leaked"');
        }),
      );

      apiRouter.get(
        '/test/pg-unique-error',
        asyncHandler(async () => {
          throw Object.assign(new Error('duplicate key value violates unique constraint'), {
            code: '23505',
          });
        }),
      );

      apiRouter.get('/test/ping', (req, res) => {
        sendSuccess(req, res, { ok: true }, 200);
      });
    },
  });
}

describe('Centralised error handling, validation & rate limiting', () => {
  it('returns 404 JSON envelope for unknown routes', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.data).toBeNull();
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
    expect(res.body.requestId).toBeTruthy();
  });

  it('validates request payload via Zod middleware and returns field details', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app)
      .post('/api/v1/test/validate')
      .send({ latitude: 120, label: 'a' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'body.latitude' }),
        expect.objectContaining({ field: 'body.label' }),
      ]),
    );
  });

  it('passes valid payloads through validation middleware', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app)
      .post('/api/v1/test/validate')
      .send({ latitude: 12.9716, label: 'Scene' });

    expect(res.status).toBe(200);
    expect(res.body.data.accepted).toEqual({ latitude: 12.9716, label: 'Scene' });
  });

  it('returns 400 INVALID_JSON for malformed JSON bodies', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app)
      .post('/api/v1/test/validate')
      .set('Content-Type', 'application/json')
      .send('{bad-json');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('maps AppError thrown in async handler cleanly', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app).get('/api/v1/test/app-error');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AMBULANCE_UNAVAILABLE');
    expect(res.body.error.message).toBe('Ambulance is already assigned');
  });

  it('maps PostgreSQL unique violation error code to 409 conflict', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app).get('/api/v1/test/pg-unique-error');

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('UNIQUE_VIOLATION');
    expect(res.body.error.message).not.toContain('duplicate key');
  });

  it('hides internal error message and stack trace on unexpected 500 errors', async () => {
    const app = buildAppWithTestRoutes();
    const res = await request(app).get('/api/v1/test/unexpected-error');

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(res.body.error.message).toBe('An unexpected internal error occurred');
    expect(JSON.stringify(res.body)).not.toContain('secret_password');
    expect(JSON.stringify(res.body)).not.toContain('SELECT *');
    expect(res.body.error.stack).toBeUndefined();
  });

  it('enforces rate limiting with consistent JSON error envelope', async () => {
    const app = buildAppWithTestRoutes(2);

    expect((await request(app).get('/api/v1/test/ping')).status).toBe(200);
    expect((await request(app).get('/api/v1/test/ping')).status).toBe(200);
    const limited = await request(app).get('/api/v1/test/ping');

    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.body.requestId).toBeTruthy();
  });
});
