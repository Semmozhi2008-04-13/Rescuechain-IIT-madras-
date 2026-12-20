import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt, { TokenExpiredError, type JwtPayload } from 'jsonwebtoken';
import { AppError } from '../../errors/AppError';
import type { RoleCode } from '../users/users.types';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const JWT_ISSUER = 'rescuechain-api';
export const JWT_AUDIENCE = 'rescuechain-client';

export interface AccessTokenClaims {
  sub: string;
  email: string;
  roles: RoleCode[];
  hospitalId: string | null;
  canAuthorClinicalRequirements: boolean;
  jti: string;
}

export function signAccessToken(
  claims: Omit<AccessTokenClaims, 'jti'>,
  secret: string,
  expiresInSeconds = ACCESS_TOKEN_TTL_SECONDS,
): string {
  const payload: AccessTokenClaims = {
    ...claims,
    jti: randomUUID(),
  };

  return jwt.sign(payload, secret, {
    algorithm: 'HS256',
    expiresIn: expiresInSeconds,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

export function verifyAccessToken(token: string, secret: string): AccessTokenClaims {
  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as JwtPayload & Partial<AccessTokenClaims>;

    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      !Array.isArray(decoded.roles) ||
      typeof decoded.jti !== 'string'
    ) {
      throw AppError.unauthorized('Invalid authentication token payload', 'INVALID_TOKEN');
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      roles: decoded.roles as RoleCode[],
      hospitalId: decoded.hospitalId ?? null,
      canAuthorClinicalRequirements: Boolean(decoded.canAuthorClinicalRequirements),
      jti: decoded.jti,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (error instanceof TokenExpiredError) {
      throw AppError.unauthorized('Authentication session has expired', 'TOKEN_EXPIRED');
    }
    throw AppError.unauthorized('Invalid authentication token', 'INVALID_TOKEN');
  }
}

export function generateRefreshToken(): string {
  return randomBytes(48).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}
