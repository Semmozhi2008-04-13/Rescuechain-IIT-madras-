import { createServer, type Server as HttpServer } from 'node:http';
import { createApp } from './app';
import { getEnv, EnvValidationError } from './config/env';
import { createLogger } from './config/logger';
import { checkDatabaseConnection, closeDbPool, createDbPool } from './db/pool';
import { UsersRepository } from './modules/users/users.repository';
import {
  closeSocketServer,
  createSocketServer,
  emitAmbulanceLocationUpdated,
  emitIncidentRealtimeEvent,
  emitWorkflowRealtimeEvent,
} from './realtime/socketServer';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function closeHttpServer(server: HttpServer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = createLogger(env);
  const dbPool = createDbPool(env, logger);

  const dbStatus = await checkDatabaseConnection(dbPool);
  if (!dbStatus.ok) {
    logger.warn(
      { dbStatus },
      'PostgreSQL connectivity check failed at startup; server starting in degraded mode',
    );
  } else if (!dbStatus.postgisAvailable) {
    logger.warn(
      { dbStatus },
      'PostgreSQL connected, but PostGIS extension is not available yet',
    );
  } else {
    logger.info({ dbStatus }, 'PostgreSQL and PostGIS connectivity verified');
  }

  let ioRef: ReturnType<typeof createSocketServer> | null = null;
  const app = createApp({
    env,
    logger,
    dbPool,
    onLocationUpdated: (event) => {
      if (ioRef) {
        emitAmbulanceLocationUpdated(ioRef, event);
      }
    },
    onIncidentLifecycleEvent: (event) => {
      if (ioRef) {
        emitIncidentRealtimeEvent(ioRef, event);
      }
    },
    onWorkflowEvent: (event) => {
      if (ioRef) {
        emitWorkflowRealtimeEvent(ioRef, event);
      }
    },
  });
  const usersRepo = new UsersRepository(dbPool);
  const httpServer = createServer(app);
  const io = createSocketServer({
    httpServer,
    env,
    logger,
    checks: {
      isUserActive: async (userId) => {
        const user = await usersRepo.findById(userId);
        return Boolean(user && user.isActive);
      },
      isUserRosteredOnAmbulance: (userId, ambulanceId) =>
        usersRepo.isUserRosteredOnAmbulance(userId, ambulanceId),
      isUserAssignedToIncident: (userId, incidentId) =>
        usersRepo.isUserAssignedToIncident(userId, incidentId),
      hospitalHasActiveReferral: (hospitalId, incidentId) =>
        usersRepo.hospitalHasActiveReferralForIncident(hospitalId, incidentId),
    },
  });
  ioRef = io;

  httpServer.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        nodeEnv: env.NODE_ENV,
        corsAllowedOrigins: env.CORS_ALLOWED_ORIGINS,
      },
      'RescueChain backend server listening',
    );
  });

  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    logger.info({ signal }, 'Graceful shutdown initiated');

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing process exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExitTimer.unref();

    try {
      await closeSocketServer(io);
      await closeHttpServer(httpServer);
      await closeDbPool(dbPool);
      clearTimeout(forceExitTimer);
      logger.info('Graceful shutdown completed cleanly');
      process.exit(0);
    } catch (error) {
      clearTimeout(forceExitTimer);
      logger.error(
        { err: error instanceof Error ? { name: error.name, message: error.message } : error },
        'Error during graceful shutdown',
      );
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('unhandledRejection', (reason) => {
    logger.fatal(
      { err: reason instanceof Error ? { name: reason.name, message: reason.message } : reason },
      'Unhandled promise rejection',
    );
    void shutdown('unhandledRejection');
  });

  process.on('uncaughtException', (error) => {
    logger.fatal(
      { err: { name: error.name, message: error.message, stack: error.stack } },
      'Uncaught exception',
    );
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((error: unknown) => {
  if (error instanceof EnvValidationError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  const message = error instanceof Error ? error.message : 'Unknown bootstrap error';
  process.stderr.write(`Fatal startup error: ${message}\n`);
  process.exit(1);
});
