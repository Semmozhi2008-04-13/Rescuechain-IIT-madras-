import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';
import type { AppEnv } from '../config/env';
import type { ApiErrorResponse } from '../types/api';

export function createRateLimiter(
  options: Pick<AppEnv, 'RATE_LIMIT_WINDOW_MS' | 'RATE_LIMIT_MAX_REQUESTS'> & {
    NODE_ENV?: AppEnv['NODE_ENV'];
  },
): RequestHandler {
  const maxRequests =
    options.NODE_ENV === 'development'
      ? Math.max(options.RATE_LIMIT_MAX_REQUESTS, 600)
      : options.RATE_LIMIT_MAX_REQUESTS;

  return rateLimit({
    windowMs: options.RATE_LIMIT_WINDOW_MS,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) =>
      req.path === '/health/live' ||
      req.path === '/api/v1/health/live' ||
      req.path === '/auth/logout' ||
      req.path === '/api/v1/auth/logout',
    handler: (req, res) => {
      const payload: ApiErrorResponse = {
        success: false,
        data: null,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests, please try again later',
        },
        requestId: req.requestId,
      };
      res.status(429).json(payload);
    },
  });
}
