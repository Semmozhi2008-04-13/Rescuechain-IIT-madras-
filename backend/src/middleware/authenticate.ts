import type { RequestHandler } from 'express';
import { AppError } from '../errors/AppError';
import { ACCESS_COOKIE_NAME, parseCookieHeader } from '../modules/auth/cookies';
import { verifyAccessToken } from '../modules/auth/tokens';
import { getPermissionsForRoles } from '../modules/users/users.types';

export interface AuthenticateOptions {
  jwtAccessSecret: string;
  /**
   * Optional live account check (recommended in production so deactivated users
   * are blocked before the 15-minute access token naturally expires).
   */
  isUserActive?: (userId: string) => Promise<boolean>;
}

export function createAuthenticateMiddleware(options: AuthenticateOptions): RequestHandler {
  return async (req, _res, next) => {
    try {
      const cookies = parseCookieHeader(req.headers.cookie);
      const token = cookies[ACCESS_COOKIE_NAME];

      if (!token) {
        throw AppError.unauthorized('Authentication required', 'UNAUTHENTICATED');
      }

      const claims = verifyAccessToken(token, options.jwtAccessSecret);

      if (options.isUserActive) {
        const active = await options.isUserActive(claims.sub);
        if (!active) {
          throw AppError.unauthorized('Account is inactive or no longer exists', 'ACCOUNT_INACTIVE');
        }
      }

      req.user = {
        id: claims.sub,
        email: claims.email,
        roles: claims.roles,
        permissions: getPermissionsForRoles(claims.roles),
        hospitalId: claims.hospitalId,
        canAuthorClinicalRequirements: claims.canAuthorClinicalRequirements,
      };

      next();
    } catch (error) {
      next(error);
    }
  };
}
