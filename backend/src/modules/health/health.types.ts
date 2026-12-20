import type { DatabaseHealthStatus } from '../../db/pool';

export interface LivenessResponse {
  status: 'ok';
  service: 'rescuechain-backend';
  timestamp: string;
  uptimeSeconds: number;
}

export interface ReadinessResponse {
  status: 'ready' | 'degraded' | 'not_ready';
  service: 'rescuechain-backend';
  timestamp: string;
  database: DatabaseHealthStatus;
  osrm: {
    configured: boolean;
    baseUrl: string;
  };
}
