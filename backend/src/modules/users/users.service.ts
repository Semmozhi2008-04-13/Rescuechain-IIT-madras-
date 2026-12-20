import type { Pool, PoolClient } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import { hashPassword } from '../auth/password';
import type { AuthRepository } from '../auth/auth.repository';
import { stripPasswordHash, type UsersRepository } from './users.repository';
import type {
  CreateUserInput,
  ListUsersQuery,
  PublicUser,
  RoleCode,
  RoleRecord,
  UpdateUserInput,
} from './users.types';

export interface RequestActor {
  id: string;
  roles: RoleCode[];
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export class UsersService {
  constructor(
    private readonly pool: Pool,
    private readonly usersRepo: UsersRepository,
    private readonly authRepo: AuthRepository,
    private readonly auditService: AuditService,
  ) {}

  async listRoles(): Promise<RoleRecord[]> {
    return this.usersRepo.listRoles();
  }

  async listUsers(query: ListUsersQuery): Promise<{ rows: PublicUser[]; total: number }> {
    return this.usersRepo.list(query);
  }

  async getUserById(id: string): Promise<PublicUser> {
    const user = await this.usersRepo.findById(id);
    if (!user) {
      throw AppError.notFound('User not found', 'USER_NOT_FOUND');
    }
    return stripPasswordHash(user);
  }

  async createUser(input: CreateUserInput, actor: RequestActor): Promise<PublicUser> {
    const uniqueRoles = [...new Set(input.roleCodes)];
    const hospitalId = input.hospitalId ?? null;

    if (uniqueRoles.includes('HOSPITAL_REPRESENTATIVE') && !hospitalId) {
      throw AppError.unprocessable(
        'HOSPITAL_REPRESENTATIVE accounts must be linked to a hospitalId',
        'HOSPITAL_ID_REQUIRED',
      );
    }

    const passwordHash = await hashPassword(input.password);

    return withTransaction(this.pool, async (client: PoolClient) => {
      const roles = await this.usersRepo.findRolesByCodes(uniqueRoles, client);
      if (roles.length !== uniqueRoles.length) {
        throw AppError.badRequest('One or more requested roles do not exist', 'INVALID_ROLE');
      }

      const existing = await this.usersRepo.findByEmail(input.email, client);
      if (existing) {
        throw AppError.conflict('A user with this email already exists', 'EMAIL_ALREADY_EXISTS');
      }

      const userId = await this.usersRepo.insertUser(
        {
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          phone: input.phone ?? null,
          hospitalId,
          mustChangePassword: input.mustChangePassword ?? true,
        },
        client,
      );

      await this.usersRepo.replaceUserRoles(
        userId,
        roles.map((r) => r.id),
        actor.id,
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'USER_CREATED',
          entityType: 'user',
          entityId: userId,
          outcome: 'SUCCESS',
          metadata: { roleCodes: uniqueRoles, hospitalId },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const created = await this.usersRepo.findById(userId, client);
      if (!created) {
        throw AppError.internal('Created user could not be loaded');
      }
      return stripPasswordHash(created);
    });
  }

  async updateUser(id: string, input: UpdateUserInput, actor: RequestActor): Promise<PublicUser> {
    return withTransaction(this.pool, async (client: PoolClient) => {
      const target = await this.usersRepo.findById(id, client);
      if (!target) {
        throw AppError.notFound('User not found', 'USER_NOT_FOUND');
      }

      if (input.isActive === false && target.isActive && target.roles.includes('ADMIN')) {
        const activeAdmins = await this.usersRepo.countActiveAdmins(client);
        if (activeAdmins <= 1) {
          throw AppError.conflict(
            'Cannot deactivate the last active ADMIN account',
            'LAST_ADMIN_PROTECTION',
          );
        }
      }

      const resultingHospitalId = input.hospitalId !== undefined ? input.hospitalId : target.hospitalId;
      if (target.roles.includes('HOSPITAL_REPRESENTATIVE') && !resultingHospitalId) {
        throw AppError.unprocessable(
          'HOSPITAL_REPRESENTATIVE accounts must remain linked to a hospitalId',
          'HOSPITAL_ID_REQUIRED',
        );
      }

      await this.usersRepo.updateUser(id, input, client);

      // Immediately revoke active refresh sessions when an account is deactivated.
      if (input.isActive === false && target.isActive) {
        await this.authRepo.revokeAllForUser(id, client);
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: input.isActive === false ? 'USER_DEACTIVATED' : 'USER_UPDATED',
          entityType: 'user',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { changedFields: Object.keys(input) },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const updated = await this.usersRepo.findById(id, client);
      if (!updated) {
        throw AppError.internal('Updated user could not be loaded');
      }
      return stripPasswordHash(updated);
    });
  }

  async replaceRoles(
    id: string,
    roleCodes: RoleCode[],
    actor: RequestActor,
  ): Promise<PublicUser> {
    const uniqueRoles = [...new Set(roleCodes)];

    return withTransaction(this.pool, async (client: PoolClient) => {
      const target = await this.usersRepo.findById(id, client);
      if (!target) {
        throw AppError.notFound('User not found', 'USER_NOT_FOUND');
      }

      if (uniqueRoles.includes('HOSPITAL_REPRESENTATIVE') && !target.hospitalId) {
        throw AppError.unprocessable(
          'Assign a hospitalId before granting HOSPITAL_REPRESENTATIVE role',
          'HOSPITAL_ID_REQUIRED',
        );
      }

      const removingAdmin = target.roles.includes('ADMIN') && !uniqueRoles.includes('ADMIN');
      if (removingAdmin && target.isActive) {
        const activeAdmins = await this.usersRepo.countActiveAdmins(client);
        if (activeAdmins <= 1) {
          throw AppError.conflict(
            'Cannot remove ADMIN role from the last active ADMIN account',
            'LAST_ADMIN_PROTECTION',
          );
        }
      }

      const roles = await this.usersRepo.findRolesByCodes(uniqueRoles, client);
      if (roles.length !== uniqueRoles.length) {
        throw AppError.badRequest('One or more requested roles do not exist', 'INVALID_ROLE');
      }

      await this.usersRepo.replaceUserRoles(
        id,
        roles.map((r) => r.id),
        actor.id,
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'USER_ROLES_CHANGED',
          entityType: 'user',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { previousRoles: target.roles, newRoles: uniqueRoles },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const updated = await this.usersRepo.findById(id, client);
      if (!updated) {
        throw AppError.internal('Updated user could not be loaded');
      }
      return stripPasswordHash(updated);
    });
  }
}
