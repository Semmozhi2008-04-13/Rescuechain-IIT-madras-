import { checkDatabaseConnection, type DatabaseHealthStatus } from '../../db/pool';
import type { Pool } from 'pg';
import type { LivenessResponse, ReadinessResponse } from './health.types';

export interface HealthServiceDeps {
  dbPool: Pick<Pool, 'query'>;
  osrmBaseUrl: string;
  checkDb?: (pool: Pick<Pool, 'query'>) => Promise<DatabaseHealthStatus>;
}

export class HealthService {
  private readonly dbPool: Pick<Pool, 'query'>;
  private readonly osrmBaseUrl: string;
  private readonly checkDb: (pool: Pick<Pool, 'query'>) => Promise<DatabaseHealthStatus>;

  constructor(deps: HealthServiceDeps) {
    this.dbPool = deps.dbPool;
    this.osrmBaseUrl = deps.osrmBaseUrl;
    this.checkDb = deps.checkDb ?? checkDatabaseConnection;
  }

  getLiveness(): LivenessResponse {
    return {
      status: 'ok',
      service: 'rescuechain-backend',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    };
  }

  async getReadiness(): Promise<{ httpStatus: number; body: ReadinessResponse }> {
    const database = await this.checkDb(this.dbPool);

    let status: ReadinessResponse['status'];
    let httpStatus: number;

    if (!database.ok) {
      status = 'not_ready';
      httpStatus = 503;
    } else if (!database.postgisAvailable) {
      status = 'degraded';
      httpStatus = 503;
    } else {
      status = 'ready';
      httpStatus = 200;
    }

    return {
      httpStatus,
      body: {
        status,
        service: 'rescuechain-backend',
        timestamp: new Date().toISOString(),
        database,
        osrm: {
          configured: Boolean(this.osrmBaseUrl),
          baseUrl: this.osrmBaseUrl,
        },
      },
    };
  }
}
