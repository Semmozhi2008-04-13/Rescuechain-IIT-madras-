import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import type { HealthController } from './health.controller';

export function createHealthRouter(controller: HealthController): Router {
  const router = Router();

  router.get('/', controller.getHealth);
  router.get('/live', controller.getLive);
  router.get('/ready', asyncHandler(controller.getReady));

  return router;
}
