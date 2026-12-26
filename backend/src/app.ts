import cors from 'cors';
import express, { type Express, type Router } from 'express';
import helmet from 'helmet';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { createCorsOptions } from './config/cors';
import type { AppEnv } from './config/env';
import type { DatabaseHealthStatus } from './db/pool';
import type { AmbulanceLocationBroadcastEvent } from './modules/ambulances/ambulances.types';
import { DemoSimulator, createDemoSimulatorRouter } from './realtime/demoSimulator';
import type { IncidentLifecycleEvent } from './modules/incidents/incidents.service';
import type { WorkflowRealtimeEvent } from './realtime/socketServer';
import { createErrorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFoundHandler';
import { createRateLimiter } from './middleware/rateLimiter';
import { requestIdMiddleware } from './middleware/requestId';
import { createRequestLogger } from './middleware/requestLogger';
import { AmbulancesController } from './modules/ambulances/ambulances.controller';
import { AmbulancesRepository } from './modules/ambulances/ambulances.repository';
import { createAmbulancesRouter } from './modules/ambulances/ambulances.routes';
import { AmbulancesService } from './modules/ambulances/ambulances.service';
import { AuditController } from './modules/audit/audit.controller';
import { AuditRepository } from './modules/audit/audit.repository';
import { createAuditRouter } from './modules/audit/audit.routes';
import { AuditService } from './modules/audit/audit.service';
import { AuthController } from './modules/auth/auth.controller';
import { AuthRepository } from './modules/auth/auth.repository';
import { createAuthRouter } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { createAuthenticateMiddleware } from './middleware/authenticate';
import { HealthController } from './modules/health/health.controller';
import { createHealthRouter } from './modules/health/health.routes';
import { HealthService } from './modules/health/health.service';
import { HospitalsController } from './modules/hospitals/hospitals.controller';
import { HospitalsRepository } from './modules/hospitals/hospitals.repository';
import { createCapabilitiesRouter, createHospitalsRouter } from './modules/hospitals/hospitals.routes';
import { HospitalsService } from './modules/hospitals/hospitals.service';
import { OsrmClient } from './integrations/osrm.client';
import { ClinicalRequirementsRepository } from './modules/clinical-requirements/clinicalRequirements.repository';
import { IncidentsController } from './modules/incidents/incidents.controller';
import { IncidentsRepository } from './modules/incidents/incidents.repository';
import { createAssignmentsRouter, createIncidentsRouter } from './modules/incidents/incidents.routes';
import { IncidentsService } from './modules/incidents/incidents.service';
import { RecommendationsService } from './modules/recommendations/recommendations.service';
import {
  createIncidentWorkflowRouter,
  createReferralsRouter,
  createTransfersRouter,
} from './modules/referrals/innovations.routes';
import { ReferralsRepository } from './modules/referrals/referrals.repository';
import { ReferralsService } from './modules/referrals/referrals.service';
import { RoutingRepository } from './modules/routing/routing.repository';
import { RoutingService } from './modules/routing/routing.service';
import { VerificationsRepository } from './modules/verifications/verifications.repository';
import { VerificationsService } from './modules/verifications/verifications.service';
import { UsersController } from './modules/users/users.controller';
import { UsersRepository } from './modules/users/users.repository';
import { createRolesRouter, createUsersRouter } from './modules/users/users.routes';
import { UsersService } from './modules/users/users.service';

export interface CreateAppOptions {
  env: AppEnv;
  logger: Logger;
  dbPool: Pick<Pool, 'query'>;
  checkDb?: (pool: Pick<Pool, 'query'>) => Promise<DatabaseHealthStatus>;
  onLocationUpdated?: (event: AmbulanceLocationBroadcastEvent) => void;
  onIncidentLifecycleEvent?: (event: IncidentLifecycleEvent) => void;
  onWorkflowEvent?: (event: WorkflowRealtimeEvent) => void;
  /**
   * Optional mount point used by future feature modules or isolated tests.
   */
  configureRoutes?: (apiRouter: Router) => void;
}

export function createApp(options: CreateAppOptions): Express {
  const {
    env,
    logger,
    dbPool,
    checkDb,
    onLocationUpdated,
    onIncidentLifecycleEvent,
    onWorkflowEvent,
    configureRoutes,
  } = options;

  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  // 1. Request correlation & structured access logging
  app.use(requestIdMiddleware);
  app.use(createRequestLogger(logger));

  // 2. Security headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
        },
      },
    }),
  );

  // 3. Strict CORS allowlist
  app.use(cors(createCorsOptions(env.CORS_ALLOWED_ORIGINS)));

  // 4. Rate limiting
  app.use(createRateLimiter(env));

  // 5. Body parsing with size cap
  app.use(express.json({ limit: env.REQUEST_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: env.REQUEST_BODY_LIMIT }));

  // 6. Versioned API router
  const apiRouter = express.Router();

  const healthService = new HealthService({
    dbPool,
    osrmBaseUrl: env.OSRM_BASE_URL,
    checkDb,
  });
  const healthController = new HealthController(healthService);
  apiRouter.use('/health', createHealthRouter(healthController));

  // Auth, Users, Roles & Audit modules (using shared pg Pool)
  const fullPool = dbPool as Pool;
  const auditRepo = new AuditRepository(fullPool);
  const auditService = new AuditService(auditRepo);
  const usersRepo = new UsersRepository(fullPool);
  const authRepo = new AuthRepository(fullPool);

  const authenticate = createAuthenticateMiddleware({
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    isUserActive: async (userId) => {
      const user = await usersRepo.findById(userId);
      return Boolean(user && user.isActive);
    },
  });

  const authService = new AuthService({
    pool: fullPool,
    usersRepo,
    authRepo,
    auditService,
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    isProduction: env.NODE_ENV === 'production',
  });
  const authController = new AuthController(authService, {
    isProduction: env.NODE_ENV === 'production',
  });
  apiRouter.use('/auth', createAuthRouter(authController, authenticate));

  const usersService = new UsersService(fullPool, usersRepo, authRepo, auditService);
  const usersController = new UsersController(usersService);
  apiRouter.use('/users', createUsersRouter(usersController, authenticate));
  apiRouter.use('/roles', createRolesRouter(usersController, authenticate));

  const auditController = new AuditController(auditService);
  apiRouter.use('/audit-logs', createAuditRouter(auditController, authenticate));

  // Hospitals & Clinical Capabilities intelligence module
  const hospitalsRepo = new HospitalsRepository(fullPool);
  const hospitalsService = new HospitalsService(fullPool, hospitalsRepo, auditService);
  const hospitalsController = new HospitalsController(hospitalsService);
  apiRouter.use('/capabilities', createCapabilitiesRouter(hospitalsController, authenticate));
  apiRouter.use('/hospitals', createHospitalsRouter(hospitalsController, authenticate));

  // Ambulances & Incidents modules
  const ambulancesRepo = new AmbulancesRepository(fullPool);
  const ambulancesService = new AmbulancesService(
    fullPool,
    ambulancesRepo,
    auditService,
    onLocationUpdated,
  );
  const ambulancesController = new AmbulancesController(ambulancesService);
  apiRouter.use(
    '/ambulances',
    createAmbulancesRouter(
      ambulancesController,
      authenticate,
      (userId, ambulanceId) => usersRepo.isUserRosteredOnAmbulance(userId, ambulanceId),
    ),
  );

  const incidentsRepo = new IncidentsRepository(fullPool);
  const incidentsService = new IncidentsService(
    fullPool,
    incidentsRepo,
    ambulancesRepo,
    usersRepo,
    auditService,
    onIncidentLifecycleEvent,
  );
  const incidentsController = new IncidentsController(incidentsService);
  const incidentScopeChecks = {
    isUserAssignedToIncident: (userId: string, incidentId: string) =>
      usersRepo.isUserAssignedToIncident(userId, incidentId),
    hospitalHasActiveReferral: (hospitalId: string, incidentId: string) =>
      usersRepo.hospitalHasActiveReferralForIncident(hospitalId, incidentId),
  };

  apiRouter.use(
    '/incidents',
    createIncidentsRouter(incidentsController, authenticate, incidentScopeChecks),
  );
  apiRouter.use('/assignments', createAssignmentsRouter(incidentsController, authenticate));

  // Core innovations: Clinical Requirements, Routing (OSRM non-traffic-aware),
  // Verifications (append-only), Recommendations (filter-first/rank-second), Referrals & Transfers
  const clinicalRepo = new ClinicalRequirementsRepository(fullPool);
  const routingRepo = new RoutingRepository(fullPool);
  const osrmClient = new OsrmClient({
    baseUrl: env.OSRM_BASE_URL,
    timeoutMs: env.OSRM_TIMEOUT_MS,
  });
  const routingService = new RoutingService(routingRepo, osrmClient);
  const verificationsRepo = new VerificationsRepository(fullPool);
  const verificationsService = new VerificationsService(
    fullPool,
    verificationsRepo,
    incidentsRepo,
    hospitalsRepo,
    auditService,
  );
  const recommendationsService = new RecommendationsService(
    fullPool,
    incidentsRepo,
    hospitalsRepo,
    clinicalRepo,
    routingService,
    verificationsRepo,
    auditService,
  );
  const referralsRepo = new ReferralsRepository(fullPool);
  const referralsService = new ReferralsService(
    fullPool,
    referralsRepo,
    incidentsRepo,
    hospitalsRepo,
    verificationsRepo,
    auditService,
  );

  apiRouter.use(
    '/incidents',
    createIncidentWorkflowRouter({
      pool: fullPool,
      authenticate,
      scopeChecks: incidentScopeChecks,
      clinicalRepo,
      verificationsService,
      recommendationsService,
      referralsService,
      auditService,
      onWorkflowEvent,
    }),
  );
  apiRouter.use('/referrals', createReferralsRouter(referralsService, authenticate, onWorkflowEvent));
  apiRouter.use('/transfers', createTransfersRouter(referralsService, authenticate, onWorkflowEvent));

  // Controlled DEMO GPS simulator (disabled automatically when NODE_ENV === 'production')
  const demoSimulator = new DemoSimulator(fullPool, logger, {
    isProduction: env.NODE_ENV === 'production',
    onLocationUpdated,
  });
  apiRouter.use('/demo-simulator', createDemoSimulatorRouter(demoSimulator, authenticate));

  // Extension hook for future domain modules
  configureRoutes?.(apiRouter);

  app.use('/api/v1', apiRouter);

  // 7. 404 & centralised error handling
  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
