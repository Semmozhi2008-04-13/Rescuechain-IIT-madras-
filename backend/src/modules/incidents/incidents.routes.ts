import { Router, type RequestHandler } from 'express';
import { requireIncidentScope, requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import type { IncidentsController } from './incidents.controller';
import {
  assignAmbulanceBodySchema,
  assignmentIdParamSchema,
  createIncidentBodySchema,
  incidentIdParamSchema,
  listIncidentsQuerySchema,
  reassignAmbulanceBodySchema,
  updateAssignmentStatusBodySchema,
  updateIncidentStatusBodySchema,
} from './incidents.schema';

export interface IncidentScopeChecks {
  isUserAssignedToIncident: (userId: string, incidentId: string) => Promise<boolean>;
  hospitalHasActiveReferral: (hospitalId: string, incidentId: string) => Promise<boolean>;
}

export function createIncidentsRouter(
  controller: IncidentsController,
  authenticate: RequestHandler,
  scopeChecks: IncidentScopeChecks,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    validateRequest({ query: listIncidentsQuerySchema }),
    asyncHandler(controller.list),
  );

  router.post(
    '/',
    requireRoles('CONTROL_ROOM_OPERATOR'),
    validateRequest({ body: createIncidentBodySchema }),
    asyncHandler(controller.create),
  );

  router.get(
    '/:id',
    validateRequest({ params: incidentIdParamSchema }),
    requireIncidentScope((req) => req.params.id as string, scopeChecks),
    asyncHandler(controller.getById),
  );

  router.patch(
    '/:id/status',
    requireRoles('CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR'),
    validateRequest({ params: incidentIdParamSchema, body: updateIncidentStatusBodySchema }),
    asyncHandler(controller.updateStatus),
  );

  router.get(
    '/:id/assignments',
    validateRequest({ params: incidentIdParamSchema }),
    requireIncidentScope((req) => req.params.id as string, scopeChecks),
    asyncHandler(controller.getAssignmentHistory),
  );

  router.post(
    '/:id/assign-ambulance',
    requireRoles('CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: incidentIdParamSchema, body: assignAmbulanceBodySchema }),
    asyncHandler(controller.assignAmbulance),
  );

  router.post(
    '/:id/reassign-ambulance',
    requireRoles('CONTROL_ROOM_OPERATOR'),
    validateRequest({ params: incidentIdParamSchema, body: reassignAmbulanceBodySchema }),
    asyncHandler(controller.reassignAmbulance),
  );

  return router;
}

export function createAssignmentsRouter(
  controller: IncidentsController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate);

  router.patch(
    '/:assignmentId/status',
    requireRoles('CONTROL_ROOM_OPERATOR', 'ADMIN', 'MEDICAL_STAFF', 'AMBULANCE_DRIVER'),
    validateRequest({ params: assignmentIdParamSchema, body: updateAssignmentStatusBodySchema }),
    asyncHandler(controller.updateAssignmentStatus),
  );

  return router;
}
