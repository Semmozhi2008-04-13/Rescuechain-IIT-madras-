import { Router, type RequestHandler } from 'express';
import { requireHospitalScope, requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import type { HospitalsController } from './hospitals.controller';
import {
  createCapabilityBodySchema,
  createHospitalBodySchema,
  createHospitalContactBodySchema,
  hospitalContactParamsSchema,
  hospitalIdParamSchema,
  listHospitalsQuerySchema,
  nearbyHospitalsQuerySchema,
  updateHospitalBodySchema,
  updateHospitalContactBodySchema,
  upsertHospitalCapabilitiesBodySchema,
  upsertHospitalEquipmentBodySchema,
  upsertHospitalSpecialistsBodySchema,
} from './hospitals.schema';

export function createCapabilitiesRouter(
  controller: HospitalsController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get('/categories', asyncHandler(controller.listCategories));
  router.get('/', asyncHandler(controller.listCapabilities));
  router.post(
    '/',
    requireRoles('ADMIN'),
    validateRequest({ body: createCapabilityBodySchema }),
    asyncHandler(controller.createCapability),
  );

  return router;
}

export function createHospitalsRouter(
  controller: HospitalsController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    validateRequest({ query: listHospitalsQuerySchema }),
    asyncHandler(controller.list),
  );

  // IMPORTANT: declare /nearby BEFORE /:id so Express doesn't match "nearby" as a UUID.
  router.get(
    '/nearby',
    requireRoles('EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR', 'ADMIN'),
    validateRequest({ query: nearbyHospitalsQuerySchema }),
    asyncHandler(controller.discoverNearby),
  );

  router.get(
    '/:id',
    validateRequest({ params: hospitalIdParamSchema }),
    asyncHandler(controller.getById),
  );

  router.post(
    '/',
    requireRoles('ADMIN'),
    validateRequest({ body: createHospitalBodySchema }),
    asyncHandler(controller.create),
  );

  router.patch(
    '/:id',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalIdParamSchema, body: updateHospitalBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.update),
  );

  router.put(
    '/:id/capabilities',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalIdParamSchema, body: upsertHospitalCapabilitiesBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.upsertCapabilities),
  );

  router.put(
    '/:id/equipment',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalIdParamSchema, body: upsertHospitalEquipmentBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.upsertEquipment),
  );

  router.put(
    '/:id/specialists',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalIdParamSchema, body: upsertHospitalSpecialistsBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.upsertSpecialists),
  );

  router.post(
    '/:id/contacts',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalIdParamSchema, body: createHospitalContactBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.createContact),
  );

  router.patch(
    '/:id/contacts/:contactId',
    requireRoles('ADMIN', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: hospitalContactParamsSchema, body: updateHospitalContactBodySchema }),
    requireHospitalScope((req) => req.params.id as string),
    asyncHandler(controller.updateContact),
  );

  return router;
}
