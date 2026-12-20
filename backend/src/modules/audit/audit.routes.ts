import { Router, type RequestHandler } from 'express';
import { requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import type { AuditController } from './audit.controller';
import { listAuditLogsQuerySchema } from './audit.schema';

export function createAuditRouter(
  controller: AuditController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.use(authenticate);
  router.get(
    '/',
    requireRoles('ADMIN'),
    validateRequest({ query: listAuditLogsQuerySchema }),
    asyncHandler(controller.list),
  );

  return router;
}
