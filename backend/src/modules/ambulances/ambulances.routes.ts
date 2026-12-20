import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAmbulanceScope, requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import type { ApiErrorResponse } from '../../types/api';
import { asyncHandler } from '../../utils/asyncHandler';
import type { AmbulancesController } from './ambulances.controller';
import {
  ambulanceIdParamSchema,
  assignCrewBodySchema,
  createAmbulanceBodySchema,
  crewAssignmentParamsSchema,
  listAmbulancesQuerySchema,
  locationHistoryQuerySchema,
  recordGpsLocationBodySchema,
  updateAmbulanceBodySchema,
} from './ambulances.schema';

const gpsRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    const payload: ApiErrorResponse = {
      success: false,
      data: null,
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many GPS updates submitted in a short period',
      },
      requestId: req.requestId,
    };
    res.status(429).json(payload);
  },
});

export function createAmbulancesRouter(
  controller: AmbulancesController,
  authenticate: RequestHandler,
  isUserRostered: (userId: string, ambulanceId: string) => Promise<boolean>,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    requireRoles('ADMIN', 'CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR'),
    validateRequest({ query: listAmbulancesQuerySchema }),
    asyncHandler(controller.list),
  );

  router.get(
    '/available',
    requireRoles('ADMIN', 'CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR'),
    asyncHandler(controller.listAvailable),
  );

  router.get(
    '/my-active',
    requireRoles('MEDICAL_STAFF', 'AMBULANCE_DRIVER'),
    asyncHandler(controller.getMyActive),
  );

  router.get(
    '/:id',
    validateRequest({ params: ambulanceIdParamSchema }),
    requireAmbulanceScope((req) => req.params.id as string, isUserRostered),
    asyncHandler(controller.getById),
  );

  router.post(
    '/',
    requireRoles('ADMIN'),
    validateRequest({ body: createAmbulanceBodySchema }),
    asyncHandler(controller.create),
  );

  router.patch(
    '/:id',
    requireRoles('ADMIN', 'CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: ambulanceIdParamSchema, body: updateAmbulanceBodySchema }),
    asyncHandler(controller.update),
  );

  router.post(
    '/:id/crew',
    requireRoles('ADMIN', 'CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: ambulanceIdParamSchema, body: assignCrewBodySchema }),
    asyncHandler(controller.assignCrew),
  );

  router.delete(
    '/:id/crew/:crewAssignmentId',
    requireRoles('ADMIN', 'CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: crewAssignmentParamsSchema }),
    asyncHandler(controller.endCrewShift),
  );

  router.post(
    '/:id/locations',
    gpsRateLimiter,
    requireRoles('MEDICAL_STAFF', 'AMBULANCE_DRIVER', 'CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: ambulanceIdParamSchema, body: recordGpsLocationBodySchema }),
    requireAmbulanceScope(
      (req) => req.params.id as string,
      isUserRostered,
      ['CONTROL_ROOM_OPERATOR'],
    ),
    asyncHandler(controller.recordLocation),
  );

  router.get(
    '/:id/locations/history',
    validateRequest({ params: ambulanceIdParamSchema, query: locationHistoryQuerySchema }),
    requireAmbulanceScope((req) => req.params.id as string, isUserRostered),
    asyncHandler(controller.getLocationHistory),
  );

  return router;
}
