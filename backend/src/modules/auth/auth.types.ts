import type { Permission, PublicUser, RoleCode } from '../users/users.types';

export interface AuthenticatedUser {
  id: string;
  email: string;
  roles: RoleCode[];
  permissions: Permission[];
  hospitalId: string | null;
  canAuthorClinicalRequirements: boolean;
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  replacedById: string | null;
}

export interface AuthSessionResult {
  user: PublicUser & { permissions: Permission[] };
  accessToken: string;
  refreshToken: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface DemoLoginInput {
  roleCode: RoleCode;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface RequestMeta {
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
}
