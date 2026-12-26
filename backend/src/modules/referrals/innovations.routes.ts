import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import {
  requireClinicalAuthoring,
  requireIncidentScope,
  requireRoles,
} from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validate';
import { asyncHandler } from '../../utils/asyncHandler';
import { sendSuccess } from '../../utils/response';
import type { Pool } from 'pg';
import type { AuditService } from '../audit/audit.service';
import type { ClinicalRequirementsRepository } from '../clinical-requirements/clinicalRequirements.repository';
import { submitClinicalRequirementsBodySchema } from '../clinical-requirements/clinicalRequirements.types';
import type { IncidentScopeChecks } from '../incidents/incidents.routes';
import type { RecommendationsService } from '../recommendations/recommendations.service';
import { runRecommendationsBodySchema } from '../recommendations/recommendations.types';
import type { RequestActor } from '../users/users.service';
import type { VerificationsService } from '../verifications/verifications.service';
import { recordVerificationBodySchema } from '../verifications/verifications.types';
import type { ReferralsService } from './referrals.service';
import {
  createReferralBodySchema,
  createTransferBodySchema,
  respondReferralBodySchema,
  selectDestinationBodySchema,
  updateTransferStatusBodySchema,
  withdrawReferralBodySchema,
} from './referrals.types';

import type { WorkflowRealtimeEvent } from '../../realtime/socketServer';

const incidentIdParam = z.object({ id: z.string().uuid() });
const uuidIdParam = z.object({ id: z.string().uuid() });
const sendReferralBodySchema = z
  .object({ notes: z.string().trim().max(500).optional() })
  .optional();

function isHospitalOnlyUser(user: NonNullable<Request['user']>): boolean {
  return (
    user.roles.includes('HOSPITAL_REPRESENTATIVE') &&
    !user.roles.includes('ADMIN') &&
    !user.roles.includes('CONTROL_ROOM_OPERATOR') &&
    !user.roles.includes('EMERGENCY_COORDINATOR')
  );
}

function extractActor(req: Request): RequestActor {
  return {
    id: req.user!.id,
    roles: req.user!.roles,
    requestId: req.requestId,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export function createIncidentWorkflowRouter(deps: {
  pool: Pool;
  authenticate: RequestHandler;
  scopeChecks: IncidentScopeChecks;
  clinicalRepo: ClinicalRequirementsRepository;
  verificationsService: VerificationsService;
  recommendationsService: RecommendationsService;
  referralsService: ReferralsService;
  auditService: AuditService;
  onWorkflowEvent?: (event: WorkflowRealtimeEvent) => void;
}): Router {
  const router = Router();
  router.use(deps.authenticate);

  // --- Clinical Requirements (MEDICAL_STAFF assigned to incident only) ---
  router.get(
    '/:id/clinical-requirements',
    validateRequest({ params: incidentIdParam }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const incidentId = req.params.id as string;
      const [current, history] = await Promise.all([
        deps.clinicalRepo.findCurrent(incidentId),
        req.query.includeHistory === 'true'
          ? deps.clinicalRepo.listHistory(incidentId)
          : Promise.resolve([]),
      ]);
      sendSuccess(req, res, { current, history }, 200);
    }),
  );

  router.post(
    '/:id/clinical-requirements',
    validateRequest({ params: incidentIdParam, body: submitClinicalRequirementsBodySchema }),
    requireClinicalAuthoring(),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks, []),
    asyncHandler(async (req, res) => {
      const incidentId = req.params.id as string;
      const actor = extractActor(req);
      const created = await withTransaction(deps.pool, async (client) => {
        const record = await deps.clinicalRepo.insertNewVersion(incidentId, actor.id, req.body, client);
        await deps.auditService.record(
          {
            requestId: actor.requestId,
            actorUserId: actor.id,
            actorRoles: actor.roles,
            action: 'CLINICAL_REQUIREMENTS_SUBMITTED',
            entityType: 'incident_clinical_requirement',
            entityId: record.id,
            outcome: 'SUCCESS',
            metadata: {
              incidentId,
              versionNumber: record.versionNumber,
              capabilityCodes: record.requiredCapabilities.map((c) => c.capabilityCode),
            },
            ipAddress: actor.ipAddress,
            userAgent: actor.userAgent,
          },
          client,
        );
        return record;
      });
      deps.onWorkflowEvent?.({
        type: 'clinical_requirement:submitted',
        incidentId,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, created, 201);
    }),
  );

  // --- Phone Readiness Verifications (append-only) ---
  router.get(
    '/:id/verifications',
    validateRequest({ params: incidentIdParam }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const hospitalId = typeof req.query.hospitalId === 'string' ? req.query.hospitalId : undefined;
      const records = await deps.verificationsService.listByIncident(
        req.params.id as string,
        hospitalId,
      );
      sendSuccess(req, res, records, 200);
    }),
  );

  router.post(
    '/:id/verifications',
    requireRoles('EMERGENCY_COORDINATOR', 'AMBULANCE_DRIVER', 'MEDICAL_STAFF'),
    validateRequest({ params: incidentIdParam, body: recordVerificationBodySchema }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const created = await deps.verificationsService.recordVerification(
        req.params.id as string,
        req.body,
        extractActor(req),
      );
      deps.onWorkflowEvent?.({
        type: 'verification:recorded',
        incidentId: req.params.id as string,
        hospitalId: created.hospitalId,
        status: created.responseStatus,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, created, 201);
    }),
  );

  // --- Filter-First, Rank-Second Recommendation Engine (NEVER auto-selects destination) ---
  router.post(
    '/:id/recommendations',
    requireRoles(
      'EMERGENCY_COORDINATOR',
      'CONTROL_ROOM_OPERATOR',
      'AMBULANCE_DRIVER',
      'MEDICAL_STAFF',
    ),
    validateRequest({ params: incidentIdParam, body: runRecommendationsBodySchema }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const result = await deps.recommendationsService.generate(
        req.params.id as string,
        req.body,
        extractActor(req),
      );
      deps.onWorkflowEvent?.({
        type: 'recommendation:generated',
        incidentId: req.params.id as string,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, result, 201);
    }),
  );

  router.get(
    '/:id/recommendations',
    requireRoles(
      'EMERGENCY_COORDINATOR',
      'CONTROL_ROOM_OPERATOR',
      'AMBULANCE_DRIVER',
      'MEDICAL_STAFF',
    ),
    validateRequest({ params: incidentIdParam }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const runs = await deps.recommendationsService.listRuns(req.params.id as string);
      sendSuccess(req, res, runs, 200);
    }),
  );

  // --- Explicit HUMAN Final Destination Selection ---
  router.post(
    '/:id/select-destination',
    requireRoles(
      'EMERGENCY_COORDINATOR',
      'CONTROL_ROOM_OPERATOR',
      'AMBULANCE_DRIVER',
      'MEDICAL_STAFF',
    ),
    validateRequest({ params: incidentIdParam, body: selectDestinationBodySchema }),
    requireIncidentScope((req) => req.params.id as string, deps.scopeChecks),
    asyncHandler(async (req, res) => {
      const result = await deps.referralsService.selectDestination(
        req.params.id as string,
        req.body,
        extractActor(req),
      );
      deps.onWorkflowEvent?.({
        type: 'destination:selected',
        incidentId: req.params.id as string,
        hospitalId: req.body.hospitalId,
        referralId: req.body.referralId ?? null,
        status: 'DESTINATION_SELECTED',
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, result, 200);
    }),
  );

  return router;
}

export function createReferralsRouter(
  referralsService: ReferralsService,
  authenticate: RequestHandler,
  onWorkflowEvent?: (event: WorkflowRealtimeEvent) => void,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    requireRoles(
      'ADMIN',
      'CONTROL_ROOM_OPERATOR',
      'EMERGENCY_COORDINATOR',
      'HOSPITAL_REPRESENTATIVE',
    ),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const isHospitalOnly = isHospitalOnlyUser(user);

      const hospitalId = isHospitalOnly
        ? (user.hospitalId ?? undefined)
        : typeof req.query.hospitalId === 'string'
          ? req.query.hospitalId
          : undefined;

      const rows = await referralsService.listReferrals({
        incidentId: typeof req.query.incidentId === 'string' ? req.query.incidentId : undefined,
        hospitalId,
      });
      sendSuccess(req, res, rows, 200);
    }),
  );

  router.get(
    '/:id',
    validateRequest({ params: uuidIdParam }),
    asyncHandler(async (req, res) => {
      const detail = await referralsService.getReferralDetail(req.params.id as string);
      const user = req.user!;
      if (isHospitalOnlyUser(user) && user.hospitalId !== detail.hospitalId) {
        throw AppError.forbidden('Access restricted to referrals for your hospital', 'RESOURCE_SCOPE_DENIED');
      }
      sendSuccess(req, res, detail, 200);
    }),
  );

  router.get(
    '/:id/events',
    validateRequest({ params: uuidIdParam }),
    asyncHandler(async (req, res) => {
      const detail = await referralsService.getReferralDetail(req.params.id as string);
      const user = req.user!;
      if (isHospitalOnlyUser(user) && user.hospitalId !== detail.hospitalId) {
        throw AppError.forbidden('Access restricted to referrals for your hospital', 'RESOURCE_SCOPE_DENIED');
      }
      sendSuccess(req, res, detail.events, 200);
    }),
  );

  router.post(
    '/',
    requireRoles('EMERGENCY_COORDINATOR'),
    validateRequest({ body: createReferralBodySchema }),
    asyncHandler(async (req, res) => {
      const created = await referralsService.createReferral(req.body, extractActor(req));
      onWorkflowEvent?.({
        type: 'referral:created',
        incidentId: created.incidentId,
        hospitalId: created.hospitalId,
        referralId: created.id,
        status: created.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, created, 201);
    }),
  );

  router.post(
    '/:id/send',
    requireRoles('EMERGENCY_COORDINATOR'),
    validateRequest({ params: uuidIdParam, body: sendReferralBodySchema }),
    asyncHandler(async (req, res) => {
      const updated = await referralsService.sendReferral(
        req.params.id as string,
        req.body?.notes,
        extractActor(req),
      );
      onWorkflowEvent?.({
        type: 'referral:sent',
        incidentId: updated.incidentId,
        hospitalId: updated.hospitalId,
        referralId: updated.id,
        status: updated.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, updated, 200);
    }),
  );

  router.post(
    '/:id/respond',
    requireRoles('HOSPITAL_REPRESENTATIVE', 'EMERGENCY_COORDINATOR'),
    validateRequest({ params: uuidIdParam, body: respondReferralBodySchema }),
    asyncHandler(async (req, res) => {
      const updated = await referralsService.respondToReferral(
        req.params.id as string,
        req.body,
        extractActor(req),
        req.user!.hospitalId,
      );
      onWorkflowEvent?.({
        type: 'referral:responded',
        incidentId: updated.incidentId,
        hospitalId: updated.hospitalId,
        referralId: updated.id,
        status: updated.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, updated, 200);
    }),
  );

  router.post(
    '/:id/withdraw',
    requireRoles('EMERGENCY_COORDINATOR'),
    validateRequest({ params: uuidIdParam, body: withdrawReferralBodySchema }),
    asyncHandler(async (req, res) => {
      const updated = await referralsService.withdrawReferral(
        req.params.id as string,
        req.body.status,
        req.body.reason,
        extractActor(req),
      );
      onWorkflowEvent?.({
        type: 'referral:withdrawn',
        incidentId: updated.incidentId,
        hospitalId: updated.hospitalId,
        referralId: updated.id,
        status: updated.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, updated, 200);
    }),
  );

  return router;
}

export function createTransfersRouter(
  referralsService: ReferralsService,
  authenticate: RequestHandler,
  onWorkflowEvent?: (event: WorkflowRealtimeEvent) => void,
): Router {
  const router = Router();
  router.use(authenticate);

  router.get(
    '/',
    requireRoles(
      'ADMIN',
      'CONTROL_ROOM_OPERATOR',
      'EMERGENCY_COORDINATOR',
      'HOSPITAL_REPRESENTATIVE',
    ),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const toHospitalId = isHospitalOnlyUser(user)
        ? (user.hospitalId ?? undefined)
        : typeof req.query.toHospitalId === 'string'
          ? req.query.toHospitalId
          : undefined;
      const rows = await referralsService.listTransfers({
        incidentId: typeof req.query.incidentId === 'string' ? req.query.incidentId : undefined,
        toHospitalId,
      });
      sendSuccess(req, res, rows, 200);
    }),
  );

  router.post(
    '/',
    requireRoles('EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR'),
    validateRequest({ body: createTransferBodySchema }),
    asyncHandler(async (req, res) => {
      const created = await referralsService.createTransfer(req.body, extractActor(req));
      onWorkflowEvent?.({
        type: 'transfer:updated',
        incidentId: created.incidentId,
        hospitalId: created.toHospitalId,
        referralId: created.referralId,
        status: created.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, created, 201);
    }),
  );

  router.patch(
    '/:id/status',
    requireRoles('EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR', 'HOSPITAL_REPRESENTATIVE'),
    validateRequest({ params: uuidIdParam, body: updateTransferStatusBodySchema }),
    asyncHandler(async (req, res) => {
      const updated = await referralsService.updateTransferStatus(
        req.params.id as string,
        req.body,
        extractActor(req),
      );
      onWorkflowEvent?.({
        type: 'transfer:updated',
        incidentId: updated.incidentId,
        hospitalId: updated.toHospitalId,
        referralId: updated.referralId,
        status: updated.status,
        timestamp: new Date().toISOString(),
      });
      sendSuccess(req, res, updated, 200);
    }),
  );

  return router;
}
