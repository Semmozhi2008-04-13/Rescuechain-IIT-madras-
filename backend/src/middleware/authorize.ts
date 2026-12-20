import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors/AppError';
import type { Permission, RoleCode } from '../modules/users/users.types';

function assertAuthenticated(req: Request) {
  if (!req.user) {
    throw AppError.unauthorized('Authentication required', 'UNAUTHENTICATED');
  }
  return req.user;
}

/**
 * Requires the authenticated user to hold AT LEAST ONE of the specified roles.
 */
export function requireRoles(...allowedRoles: RoleCode[]): RequestHandler {
  const allowed = new Set<RoleCode>(allowedRoles);
  return (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      const hasRole = user.roles.some((role) => allowed.has(role));
      if (!hasRole) {
        throw AppError.forbidden('You do not have the required role for this action', 'FORBIDDEN');
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Requires the authenticated user to hold ALL specified permissions.
 */
export function requirePermissions(...requiredPermissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      const granted = new Set<Permission>(user.permissions);
      const missing = requiredPermissions.filter((perm) => !granted.has(perm));
      if (missing.length > 0) {
        throw AppError.forbidden(
          'You do not have the required permission for this action',
          'PERMISSION_DENIED',
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Strictly restricts clinical requirement submission/updates to authorised medical staff.
 */
export function requireClinicalAuthoring(): RequestHandler {
  return (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      if (!user.canAuthorClinicalRequirements || !user.roles.includes('MEDICAL_STAFF')) {
        throw AppError.forbidden(
          'Only authorised MEDICAL_STAFF may submit or modify clinical requirements',
          'CLINICAL_AUTH_REQUIRED',
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Resource-level guard: ensures HOSPITAL_REPRESENTATIVE users may access ONLY their own hospital.
 * Privileged oversight roles (e.g. ADMIN) bypass when listed in bypassRoles.
 */
export function requireHospitalScope(
  getHospitalId: (req: Request) => string | undefined,
  bypassRoles: RoleCode[] = ['ADMIN'],
): RequestHandler {
  const bypass = new Set<RoleCode>(bypassRoles);
  return (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      if (user.roles.some((role) => bypass.has(role))) {
        next();
        return;
      }

      const targetHospitalId = getHospitalId(req);
      if (!targetHospitalId || !user.hospitalId || user.hospitalId !== targetHospitalId) {
        throw AppError.forbidden(
          'Access restricted to your assigned hospital resource',
          'RESOURCE_SCOPE_DENIED',
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Resource-level guard: ensures ambulance crew (AMBULANCE_DRIVER / MEDICAL_STAFF)
 * can access ONLY ambulances they are actively rostered onto.
 */
export function requireAmbulanceScope(
  getAmbulanceId: (req: Request) => string | undefined,
  isUserRostered: (userId: string, ambulanceId: string) => Promise<boolean>,
  bypassRoles: RoleCode[] = ['ADMIN', 'CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR'],
): RequestHandler {
  const bypass = new Set<RoleCode>(bypassRoles);
  return async (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      if (user.roles.some((role) => bypass.has(role))) {
        next();
        return;
      }

      const ambulanceId = getAmbulanceId(req);
      if (!ambulanceId) {
        throw AppError.badRequest('Ambulance identifier is required', 'INVALID_FORMAT');
      }

      const rostered = await isUserRostered(user.id, ambulanceId);
      if (!rostered) {
        throw AppError.forbidden(
          'Access restricted to your actively assigned ambulance',
          'RESOURCE_SCOPE_DENIED',
        );
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Resource-level guard: ensures crew access only assigned incidents and
 * hospital representatives access only incidents with active referrals to their hospital.
 */
export function requireIncidentScope(
  getIncidentId: (req: Request) => string | undefined,
  checks: {
    isUserAssignedToIncident: (userId: string, incidentId: string) => Promise<boolean>;
    hospitalHasActiveReferral: (hospitalId: string, incidentId: string) => Promise<boolean>;
  },
  bypassRoles: RoleCode[] = ['ADMIN', 'CONTROL_ROOM_OPERATOR', 'EMERGENCY_COORDINATOR'],
): RequestHandler {
  const bypass = new Set<RoleCode>(bypassRoles);
  return async (req, _res, next) => {
    try {
      const user = assertAuthenticated(req);
      if (user.roles.some((role) => bypass.has(role))) {
        next();
        return;
      }

      const incidentId = getIncidentId(req);
      if (!incidentId) {
        throw AppError.badRequest('Incident identifier is required', 'INVALID_FORMAT');
      }

      if (user.roles.includes('MEDICAL_STAFF') || user.roles.includes('AMBULANCE_DRIVER')) {
        const assigned = await checks.isUserAssignedToIncident(user.id, incidentId);
        if (assigned) {
          next();
          return;
        }
      }

      if (user.roles.includes('HOSPITAL_REPRESENTATIVE') && user.hospitalId) {
        const hasReferral = await checks.hospitalHasActiveReferral(user.hospitalId, incidentId);
        if (hasReferral) {
          next();
          return;
        }
      }

      throw AppError.forbidden(
        'Access denied for this incident resource',
        'RESOURCE_SCOPE_DENIED',
      );
    } catch (error) {
      next(error);
    }
  };
}
