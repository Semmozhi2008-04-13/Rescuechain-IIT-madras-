import { Router, type RequestHandler } from 'express';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { AppError } from '../errors/AppError';
import { requireRoles } from '../middleware/authorize';
import type { AmbulanceLocationBroadcastEvent } from '../modules/ambulances/ambulances.types';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';

export interface DemoSimulatorStatus {
  running: boolean;
  tickCount: number;
  intervalMs: number;
  lastTickAt: string | null;
  activeAmbulanceCount: number;
}

const DEFAULT_TICK_MS = 4_000;
const STEP_DEGREES = 0.0012; // ~130 m plausible city movement per tick

export class DemoSimulator {
  private timer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  private lastTickAt: string | null = null;
  private activeAmbulanceCount = 0;
  private ticking = false;

  constructor(
    private readonly pool: Pool,
    private readonly logger: Logger,
    private readonly options: {
      isProduction: boolean;
      intervalMs?: number;
      onLocationUpdated?: (event: AmbulanceLocationBroadcastEvent) => void;
    },
  ) {}

  getStatus(): DemoSimulatorStatus {
    return {
      running: this.timer !== null,
      tickCount: this.tickCount,
      intervalMs: this.options.intervalMs ?? DEFAULT_TICK_MS,
      lastTickAt: this.lastTickAt,
      activeAmbulanceCount: this.activeAmbulanceCount,
    };
  }

  start(): DemoSimulatorStatus {
    if (this.options.isProduction) {
      throw AppError.forbidden('Demo simulator is disabled in production', 'DEMO_DISABLED');
    }
    if (this.timer) {
      return this.getStatus();
    }

    const intervalMs = this.options.intervalMs ?? DEFAULT_TICK_MS;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    void this.tick();

    this.logger.info({ intervalMs }, 'DEMO GPS simulator started');
    return this.getStatus();
  }

  pause(): DemoSimulatorStatus {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.logger.info('DEMO GPS simulator paused');
    }
    return this.getStatus();
  }

  async reset(): Promise<DemoSimulatorStatus> {
    if (this.options.isProduction) {
      throw AppError.forbidden('Demo simulator is disabled in production', 'DEMO_DISABLED');
    }
    this.pause();
    await this.pool.query(
      `
      UPDATE ambulance_current_locations acl
      SET location = a.home_location,
          speed_kmh = 0,
          heading_degrees = 0,
          source = 'SIMULATED_GPS',
          is_simulated = TRUE,
          recorded_at = NOW(),
          received_at = NOW()
      FROM ambulances a
      WHERE acl.ambulance_id = a.id
        AND a.is_simulated = TRUE
        AND a.home_location IS NOT NULL
      `,
    );
    this.tickCount = 0;
    this.lastTickAt = new Date().toISOString();
    return this.getStatus();
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const res = await this.pool.query<{
        id: string;
        call_sign: string;
        lat: number;
        lng: number;
        target_lat: number | null;
        target_lng: number | null;
        incident_id: string | null;
      }>(
        `
        SELECT
          a.id,
          a.call_sign,
          ST_Y(acl.location::geometry) AS lat,
          ST_X(acl.location::geometry) AS lng,
          ST_Y(i.location::geometry) AS target_lat,
          ST_X(i.location::geometry) AS target_lng,
          aa.incident_id
        FROM ambulances a
        JOIN ambulance_current_locations acl ON acl.ambulance_id = a.id
        LEFT JOIN ambulance_assignments aa
          ON aa.ambulance_id = a.id
         AND aa.status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
        LEFT JOIN incidents i ON i.id = aa.incident_id
        WHERE a.is_simulated = TRUE AND a.is_active = TRUE
        `,
      );

      this.activeAmbulanceCount = res.rows.length;
      this.tickCount += 1;
      const nowIso = new Date().toISOString();
      this.lastTickAt = nowIso;

      for (let idx = 0; idx < res.rows.length; idx++) {
        const row = res.rows[idx]!;
        let nextLat = row.lat;
        let nextLng = row.lng;
        let speedKmh = 28;
        let heading = 0;

        if (row.target_lat !== null && row.target_lng !== null) {
          // Move smoothly toward the assigned incident scene (~130 m per tick)
          const dLat = row.target_lat - row.lat;
          const dLng = row.target_lng - row.lng;
          const dist = Math.hypot(dLat, dLng);
          if (dist > STEP_DEGREES) {
            nextLat = row.lat + (dLat / dist) * STEP_DEGREES;
            nextLng = row.lng + (dLng / dist) * STEP_DEGREES;
            heading = (Math.atan2(dLng, dLat) * 180) / Math.PI;
            if (heading < 0) heading += 360;
            speedKmh = 42;
          } else {
            nextLat = row.target_lat;
            nextLng = row.target_lng;
            speedKmh = 0;
          }
        } else {
          // Gentle local patrol circle around current position (~60 m step)
          const angle = ((this.tickCount + idx) * 0.45) % (Math.PI * 2);
          nextLat = row.lat + Math.sin(angle) * 0.0005;
          nextLng = row.lng + Math.cos(angle) * 0.0005;
          heading = (angle * 180) / Math.PI;
          if (heading < 0) heading += 360;
          speedKmh = 22;
        }

        await this.pool.query(
          `
          UPDATE ambulance_current_locations
          SET location = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
              speed_kmh = $4,
              heading_degrees = $5,
              accuracy_meters = 8,
              source = 'SIMULATED_GPS',
              is_simulated = TRUE,
              recorded_at = $6,
              received_at = $6
          WHERE ambulance_id = $1
          `,
          [row.id, nextLng, nextLat, speedKmh, Math.round(heading), nowIso],
        );

        this.options.onLocationUpdated?.({
          ambulanceId: row.id,
          callSign: row.call_sign,
          incidentId: row.incident_id,
          latitude: nextLat,
          longitude: nextLng,
          accuracyMeters: 8,
          speedKmh,
          headingDegrees: Math.round(heading),
          source: 'SIMULATED_GPS',
          isSimulated: true,
          recordedAt: nowIso,
          receivedAt: nowIso,
          freshness: 'FRESH',
        });
      }
    } catch (error) {
      this.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'DEMO GPS simulator tick failed',
      );
    } finally {
      this.ticking = false;
    }
  }
}

export function createDemoSimulatorRouter(
  simulator: DemoSimulator,
  authenticate: RequestHandler,
): Router {
  const router = Router();
  router.use(authenticate, requireRoles('CONTROL_ROOM_OPERATOR', 'ADMIN'));

  router.get(
    '/status',
    asyncHandler(async (req, res) => {
      sendSuccess(req, res, simulator.getStatus(), 200);
    }),
  );

  router.post(
    '/start',
    asyncHandler(async (req, res) => {
      sendSuccess(req, res, simulator.start(), 200);
    }),
  );

  router.post(
    '/pause',
    asyncHandler(async (req, res) => {
      sendSuccess(req, res, simulator.pause(), 200);
    }),
  );

  router.post(
    '/reset',
    asyncHandler(async (req, res) => {
      sendSuccess(req, res, await simulator.reset(), 200);
    }),
  );

  return router;
}
