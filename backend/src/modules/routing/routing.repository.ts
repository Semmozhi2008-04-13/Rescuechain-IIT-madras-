import type { Pool, PoolClient } from 'pg';
import type { RouteEstimateRecord, RouteOriginType, RouteProvider } from './routing.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export class RoutingRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async insertEstimate(
    data: {
      incidentId: string;
      hospitalId: string;
      originType: RouteOriginType;
      originLatitude: number;
      originLongitude: number;
      originAmbulanceId?: string | null;
      straightLineDistanceMeters: number;
      roadDistanceMeters: number | null;
      roadDurationSeconds: number | null;
      routeProvider: RouteProvider;
      isFallbackEstimate: boolean;
      ttlSeconds?: number;
    },
    client?: DbExecutor,
  ): Promise<RouteEstimateRecord> {
    const db = client ?? this.pool;
    const ttlSeconds = data.ttlSeconds ?? 120;
    const result = await db.query<{
      id: string;
      incident_id: string;
      hospital_id: string;
      origin_type: RouteOriginType;
      straight_line_distance_m: string;
      road_distance_m: string | null;
      road_duration_seconds: number | null;
      route_provider: RouteProvider;
      is_fallback_estimate: boolean;
      calculated_at: string;
    }>(
      `
      INSERT INTO hospital_route_estimates (
        incident_id, hospital_id, origin_type, origin_location, origin_ambulance_id,
        straight_line_distance_m, road_distance_m, road_duration_seconds,
        route_provider, is_fallback_estimate, expires_at
      )
      VALUES (
        $1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6,
        $7, $8, $9, $10, $11, NOW() + make_interval(secs => $12)
      )
      RETURNING
        id, incident_id, hospital_id, origin_type, straight_line_distance_m::text,
        road_distance_m::text, road_duration_seconds, route_provider,
        is_fallback_estimate, calculated_at::text
      `,
      [
        data.incidentId,
        data.hospitalId,
        data.originType,
        data.originLongitude, // PostGIS: longitude FIRST
        data.originLatitude,  // PostGIS: latitude SECOND
        data.originAmbulanceId ?? null,
        data.straightLineDistanceMeters,
        data.roadDistanceMeters,
        data.roadDurationSeconds,
        data.routeProvider,
        data.isFallbackEstimate,
        ttlSeconds,
      ],
    );
    const r = result.rows[0]!;
    return {
      id: r.id,
      incidentId: r.incident_id,
      hospitalId: r.hospital_id,
      originType: r.origin_type,
      straightLineDistanceMeters: Number(r.straight_line_distance_m),
      roadDistanceMeters: r.road_distance_m !== null ? Number(r.road_distance_m) : null,
      roadDurationSeconds: r.road_duration_seconds,
      routeProvider: r.route_provider,
      isFallbackEstimate: r.is_fallback_estimate,
      trafficAware: false,
      calculatedAt: r.calculated_at,
    };
  }
}
