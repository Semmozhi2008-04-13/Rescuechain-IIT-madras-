import { Router, type RequestHandler } from 'express';
import { requirePermissions, requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import type { UsersController } from './users.controller';
import {
  createUserBodySchema,
  listUsersQuerySchema,
  replaceUserRolesBodySchema,
  updateUserBodySchema,
  userIdParamSchema,
} from './users.schema';

export function createRolesRouter(
  controller: UsersController,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate);
  router.get('/', requireRoles('ADMIN'), requirePermissions('roles:manage'), asyncHandler(controller.listRoles));
  return router;
}

export function createUsersRouter(
  controller: UsersController,
  authenticate: RequestHandler,
): Router {
  const router = Router();

  router.use(authenticate);
  router.use(requireRoles('ADMIN'), requirePermissions('users:manage'));

  router.get(
    '/',
    validateRequest({ query: listUsersQuerySchema }),
    asyncHandler(controller.listUsers),
  );
  router.get(
    '/:id',
    validateRequest({ params: userIdParamSchema }),
    asyncHandler(controller.getUser),
  );
  router.post(
    '/',
    validateRequest({ body: createUserBodySchema }),
    asyncHandler(controller.createUser),
  );
  router.patch(
    '/:id',
    validateRequest({ params: userIdParamSchema, body: updateUserBodySchema }),
    asyncHandler(controller.updateUser),
  );
  router.put(
    '/:id/roles',
    requirePermissions('roles:manage'),
    validateRequest({ params: userIdParamSchema, body: replaceUserRolesBodySchema }),
    asyncHandler(controller.replaceRoles),
  );

  return router;
}
