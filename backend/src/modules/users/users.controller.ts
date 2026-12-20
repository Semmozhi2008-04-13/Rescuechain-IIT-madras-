import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { RequestActor, UsersService } from './users.service';
import type {
  CreateUserInput,
  ListUsersQuery,
  RoleCode,
  UpdateUserInput,
} from './users.types';

function extractActor(req: Request): RequestActor {
  return {
    id: req.user!.id,
    roles: req.user!.roles,
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  listRoles = async (req: Request, res: Response): Promise<void> => {
    const roles = await this.usersService.listRoles();
    sendSuccess(req, res, roles, 200);
  };

  listUsers = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as ListUsersQuery;
    const { rows, total } = await this.usersService.listUsers(query);
    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };

  getUser = async (req: Request, res: Response): Promise<void> => {
    const id = req.params.id as string;
    const user = await this.usersService.getUserById(id);
    sendSuccess(req, res, user, 200);
  };

  createUser = async (req: Request, res: Response): Promise<void> => {
    const input = req.body as CreateUserInput;
    const user = await this.usersService.createUser(input, extractActor(req));
    sendSuccess(req, res, user, 201);
  };

  updateUser = async (req: Request, res: Response): Promise<void> => {
    const id = req.params.id as string;
    const input = req.body as UpdateUserInput;
    const user = await this.usersService.updateUser(id, input, extractActor(req));
    sendSuccess(req, res, user, 200);
  };

  replaceRoles = async (req: Request, res: Response): Promise<void> => {
    const id = req.params.id as string;
    const { roleCodes } = req.body as { roleCodes: RoleCode[] };
    const user = await this.usersService.replaceRoles(id, roleCodes, extractActor(req));
    sendSuccess(req, res, user, 200);
  };
}
