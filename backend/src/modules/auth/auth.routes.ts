import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { validateRequest } from '../../middleware/validate';
import type { ApiErrorResponse } from '../../types/api';
import { asyncHandler } from '../../utils/asyncHandler';
import type { AuthController } from './auth.controller';
import {
  changePasswordBodySchema,
  demoLoginBodySchema,
  loginBodySchema,
} from './auth.schema';

function createAuthRateLimiter(maxRequests: number): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      const payload: ApiErrorResponse = {
        success: false,
        data: null,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts, please try again later',
        },
        requestId: req.requestId,
      };
      res.status(429).json(payload);
    },
  });
}

export function createAuthRouter(
  controller: AuthController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  const loginLimiter = createAuthRateLimiter(15);
  const demoLoginLimiter = createAuthRateLimiter(30);
  const refreshLimiter = createAuthRateLimiter(30);

  router.post(
    '/login',
    loginLimiter,
    validateRequest({ body: loginBodySchema }),
    asyncHandler(controller.login),
  );

  router.post(
    '/demo-login',
    demoLoginLimiter,
    validateRequest({ body: demoLoginBodySchema }),
    asyncHandler(controller.demoLogin),
  );

  router.post('/refresh', refreshLimiter, asyncHandler(controller.refresh));

  router.post('/logout', authenticate, asyncHandler(controller.logout));
  router.get('/me', authenticate, asyncHandler(controller.me));
  router.post(
    '/change-password',
    authenticate,
    validateRequest({ body: changePasswordBodySchema }),
    asyncHandler(controller.changePassword),
  );

  return router;
}
