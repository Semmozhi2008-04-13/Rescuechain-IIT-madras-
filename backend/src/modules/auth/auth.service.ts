import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import { stripPasswordHash, type UsersRepository } from '../users/users.repository';
import { getPermissionsForRoles, type RoleCode } from '../users/users.types';
import type { AuthRepository } from './auth.repository';
import type {
  AuthSessionResult,
  ChangePasswordInput,
  DemoLoginInput,
  LoginInput,
  RequestMeta,
} from './auth.types';
import { hashPassword, verifyPassword } from './password';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_SECONDS,
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from './tokens';

export interface AuthServiceOptions {
  pool: Pool;
  usersRepo: UsersRepository;
  authRepo: AuthRepository;
  auditService: AuditService;
  jwtAccessSecret: string;
  isProduction?: boolean;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
}

const DEMO_ACCOUNTS: Record<RoleCode, { email: string; fullName: string }> = {
  CONTROL_ROOM_OPERATOR: {
    email: 'demo-control-room@demo.rescuechain.local',
    fullName: 'Demo Control Room Operator',
  },
  EMERGENCY_COORDINATOR: {
    email: 'demo-coordinator@demo.rescuechain.local',
    fullName: 'Demo Emergency Coordinator',
  },
  AMBULANCE_DRIVER: {
    email: 'demo-driver@demo.rescuechain.local',
    fullName: 'Demo Ambulance Driver',
  },
  MEDICAL_STAFF: {
    email: 'demo-medical@demo.rescuechain.local',
    fullName: 'Demo Medical Staff',
  },
  HOSPITAL_REPRESENTATIVE: {
    email: 'demo-hospital@demo.rescuechain.local',
    fullName: 'Demo Hospital Representative',
  },
  ADMIN: {
    email: 'demo-admin@demo.rescuechain.local',
    fullName: 'Demo System Administrator',
  },
};

export class AuthService {
  private readonly accessTtl: number;
  private readonly refreshTtl: number;

  constructor(private readonly opts: AuthServiceOptions) {
    this.accessTtl = opts.accessTokenTtlSeconds ?? ACCESS_TOKEN_TTL_SECONDS;
    this.refreshTtl = opts.refreshTokenTtlSeconds ?? REFRESH_TOKEN_TTL_SECONDS;
  }

  async login(input: LoginInput, meta: RequestMeta): Promise<AuthSessionResult> {
    const user = await this.opts.usersRepo.findByEmail(input.email);

    if (!user) {
      await this.opts.auditService.record({
        requestId: meta.requestId,
        actorUserId: null,
        actorRoles: [],
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'auth',
        outcome: 'DENIED',
        metadata: { reason: 'USER_NOT_FOUND' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const passwordMatches = await verifyPassword(input.password, user.passwordHash);
    if (!passwordMatches) {
      await this.opts.auditService.record({
        requestId: meta.requestId,
        actorUserId: user.id,
        actorRoles: user.roles,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'auth',
        entityId: user.id,
        outcome: 'DENIED',
        metadata: { reason: 'INVALID_PASSWORD' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (!user.isActive) {
      await this.opts.auditService.record({
        requestId: meta.requestId,
        actorUserId: user.id,
        actorRoles: user.roles,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'auth',
        entityId: user.id,
        outcome: 'DENIED',
        metadata: { reason: 'ACCOUNT_INACTIVE' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.forbidden('Account is deactivated', 'ACCOUNT_INACTIVE');
    }

    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtl * 1000);

    await withTransaction(this.opts.pool, async (client) => {
      await this.opts.authRepo.createRefreshToken(
        {
          userId: user.id,
          tokenHash: refreshTokenHash,
          expiresAt,
          userAgent: meta.userAgent,
          ipAddress: meta.ipAddress,
        },
        client,
      );
      await this.opts.usersRepo.updateLastLogin(user.id, client);
      await this.opts.auditService.record(
        {
          requestId: meta.requestId,
          actorUserId: user.id,
          actorRoles: user.roles,
          action: 'AUTH_LOGIN_SUCCESS',
          entityType: 'auth',
          entityId: user.id,
          outcome: 'SUCCESS',
          metadata: {},
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        client,
      );
    });

    const accessToken = signAccessToken(
      {
        sub: user.id,
        email: user.email,
        roles: user.roles,
        hospitalId: user.hospitalId,
        canAuthorClinicalRequirements: user.canAuthorClinicalRequirements,
      },
      this.opts.jwtAccessSecret,
      this.accessTtl,
    );

    return {
      user: {
        ...stripPasswordHash(user),
        permissions: getPermissionsForRoles(user.roles),
      },
      accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  async demoLogin(input: DemoLoginInput, meta: RequestMeta): Promise<AuthSessionResult> {
    if (this.opts.isProduction) {
      throw AppError.forbidden('One-click demo sign in is disabled in production', 'DEMO_LOGIN_DISABLED');
    }

    const demoProfile = DEMO_ACCOUNTS[input.roleCode];
    const matchedRoles = await this.opts.usersRepo.findRolesByCodes([input.roleCode]);
    const role = matchedRoles[0];
    if (!role) {
      throw AppError.badRequest('Selected role is invalid', 'INVALID_ROLE');
    }

    const existing = await this.opts.usersRepo.findByEmail(demoProfile.email);
    if (existing && !existing.isActive) {
      throw AppError.forbidden('Demo account is deactivated', 'ACCOUNT_INACTIVE');
    }

    const rawRefreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtl * 1000);

    const userId = await withTransaction(this.opts.pool, async (client) => {
      let targetUserId = existing?.id;

      if (!targetUserId) {
        const randomPasswordHash = await hashPassword(randomBytes(32).toString('hex'));
        targetUserId = await this.opts.usersRepo.insertUser(
          {
            email: demoProfile.email,
            passwordHash: randomPasswordHash,
            fullName: demoProfile.fullName,
            phone: null,
            hospitalId: null,
            mustChangePassword: false,
          },
          client,
        );
        await this.opts.usersRepo.replaceUserRoles(targetUserId, [role.id], targetUserId, client);
      }

      await this.opts.authRepo.createRefreshToken(
        {
          userId: targetUserId,
          tokenHash: refreshTokenHash,
          expiresAt,
          userAgent: meta.userAgent,
          ipAddress: meta.ipAddress,
        },
        client,
      );

      await this.opts.usersRepo.updateLastLogin(targetUserId, client);

      await this.opts.auditService.record(
        {
          requestId: meta.requestId,
          actorUserId: targetUserId,
          actorRoles: [role.code],
          action: 'AUTH_DEMO_LOGIN',
          entityType: 'auth',
          entityId: targetUserId,
          outcome: 'SUCCESS',
          metadata: { roleCode: role.code },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        client,
      );

      return targetUserId;
    });

    const user = await this.opts.usersRepo.findById(userId);
    if (!user) {
      throw new Error('Failed to load demo user');
    }

    const accessToken = signAccessToken(
      {
        sub: user.id,
        email: user.email,
        roles: user.roles,
        hospitalId: user.hospitalId,
        canAuthorClinicalRequirements: user.canAuthorClinicalRequirements,
      },
      this.opts.jwtAccessSecret,
      this.accessTtl,
    );

    return {
      user: {
        ...stripPasswordHash(user),
        permissions: getPermissionsForRoles(user.roles),
      },
      accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  async refresh(rawRefreshToken: string | undefined, meta: RequestMeta): Promise<AuthSessionResult> {
    if (!rawRefreshToken) {
      throw AppError.unauthorized('Refresh session token missing', 'UNAUTHENTICATED');
    }

    const incomingHash = hashRefreshToken(rawRefreshToken);
    const stored = await this.opts.authRepo.findRefreshTokenByHash(incomingHash);

    if (!stored) {
      throw AppError.unauthorized('Invalid refresh session', 'INVALID_REFRESH_TOKEN');
    }

    // Reuse detection: an already-revoked token indicates potential theft — revoke ALL sessions.
    if (stored.revokedAt !== null) {
      await this.opts.authRepo.revokeAllForUser(stored.userId);
      await this.opts.auditService.record({
        requestId: meta.requestId,
        actorUserId: stored.userId,
        actorRoles: [],
        action: 'AUTH_TOKEN_REFRESH_REUSE',
        entityType: 'auth',
        entityId: stored.userId,
        outcome: 'DENIED',
        metadata: { revokedTokenId: stored.id },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.unauthorized(
        'Session token reuse detected; please sign in again',
        'TOKEN_REUSE_DETECTED',
      );
    }

    if (new Date(stored.expiresAt).getTime() <= Date.now()) {
      await this.opts.authRepo.revokeRefreshToken(stored.id, null);
      throw AppError.unauthorized('Refresh session has expired', 'TOKEN_EXPIRED');
    }

    const user = await this.opts.usersRepo.findById(stored.userId);
    if (!user || !user.isActive) {
      await this.opts.authRepo.revokeAllForUser(stored.userId);
      throw AppError.unauthorized('User account is no longer active', 'ACCOUNT_INACTIVE');
    }

    const newRawRefreshToken = generateRefreshToken();
    const newHash = hashRefreshToken(newRawRefreshToken);
    const newExpiresAt = new Date(Date.now() + this.refreshTtl * 1000);

    await withTransaction(this.opts.pool, async (client) => {
      const newTokenId = await this.opts.authRepo.createRefreshToken(
        {
          userId: user.id,
          tokenHash: newHash,
          expiresAt: newExpiresAt,
          userAgent: meta.userAgent,
          ipAddress: meta.ipAddress,
        },
        client,
      );
      await this.opts.authRepo.revokeRefreshToken(stored.id, newTokenId, client);
    });

    const accessToken = signAccessToken(
      {
        sub: user.id,
        email: user.email,
        roles: user.roles,
        hospitalId: user.hospitalId,
        canAuthorClinicalRequirements: user.canAuthorClinicalRequirements,
      },
      this.opts.jwtAccessSecret,
      this.accessTtl,
    );

    return {
      user: {
        ...stripPasswordHash(user),
        permissions: getPermissionsForRoles(user.roles),
      },
      accessToken,
      refreshToken: newRawRefreshToken,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
    actorUserId: string | null,
    meta: RequestMeta,
  ): Promise<void> {
    if (rawRefreshToken) {
      const stored = await this.opts.authRepo.findRefreshTokenByHash(
        hashRefreshToken(rawRefreshToken),
      );
      if (stored && stored.revokedAt === null) {
        await this.opts.authRepo.revokeRefreshToken(stored.id, null);
      }
    }

    await this.opts.auditService.record({
      requestId: meta.requestId,
      actorUserId,
      actorRoles: [],
      action: 'AUTH_LOGOUT',
      entityType: 'auth',
      entityId: actorUserId,
      outcome: 'SUCCESS',
      metadata: {},
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  async getMe(userId: string) {
    const user = await this.opts.usersRepo.findById(userId);
    if (!user || !user.isActive) {
      throw AppError.unauthorized('Session user is inactive or missing', 'UNAUTHENTICATED');
    }
    return {
      ...stripPasswordHash(user),
      permissions: getPermissionsForRoles(user.roles),
    };
  }

  async changePassword(
    userId: string,
    input: ChangePasswordInput,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.opts.usersRepo.findById(userId);
    if (!user || !user.isActive) {
      throw AppError.unauthorized('Authentication required', 'UNAUTHENTICATED');
    }

    const matches = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!matches) {
      throw AppError.unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
    }

    const newHash = await hashPassword(input.newPassword);

    await withTransaction(this.opts.pool, async (client) => {
      await this.opts.usersRepo.updatePassword(user.id, newHash, client);
      await this.opts.authRepo.revokeAllForUser(user.id, client);
      await this.opts.auditService.record(
        {
          requestId: meta.requestId,
          actorUserId: user.id,
          actorRoles: user.roles,
          action: 'AUTH_PASSWORD_CHANGED',
          entityType: 'auth',
          entityId: user.id,
          outcome: 'SUCCESS',
          metadata: {},
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        client,
      );
    });
  }
}
