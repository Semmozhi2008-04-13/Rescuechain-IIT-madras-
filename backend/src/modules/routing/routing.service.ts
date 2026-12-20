import type { OsrmClient } from '../../integrations/osrm.client';
import type { RoutingRepository } from './routing.repository';
import type { RouteEstimateRecord, RouteOriginType } from './routing.types';

export interface RouteDestinationTarget {
  hospitalId: string;
  latitude: number;
  longitude: number;
  straightLineDistanceMeters: number;
}

export class RoutingService {
  constructor(
    private readonly routingRepo: RoutingRepository,
    private readonly osrmClient: OsrmClient,
  ) {}

  /**
   * Calculates road-network distance & duration via OSRM (NOT traffic-aware).
   * If OSRM is unavailable, persists an explicit fallback marker with NULL road ETA —
   * never masquerading straight-line distance as road ETA.
   */
  async calculateAndPersistRoutes(
    incidentId: string,
    origin: { latitude: number; longitude: number; type: RouteOriginType; ambulanceId?: string | null },
    destinations: readonly RouteDestinationTarget[],
  ): Promise<{ osrmAvailable: boolean; error?: string; estimates: Map<string, RouteEstimateRecord> }> {
    const estimates = new Map<string, RouteEstimateRecord>();
    if (destinations.length === 0) {
      return { osrmAvailable: true, estimates };
    }

    const matrix = await this.osrmClient.getRoadMatrixFromOrigin(
      { latitude: origin.latitude, longitude: origin.longitude },
      destinations.map((d) => ({ latitude: d.latitude, longitude: d.longitude })),
    );

    for (let i = 0; i < destinations.length; i++) {
      const target = destinations[i]!;
      const entry = matrix.entries[i];
      const hasRoadData =
        matrix.available && entry && entry.distanceMeters !== null && entry.durationSeconds !== null;

      const persisted = await this.routingRepo.insertEstimate({
        incidentId,
        hospitalId: target.hospitalId,
        originType: origin.type,
        originLatitude: origin.latitude,
        originLongitude: origin.longitude,
        originAmbulanceId: origin.ambulanceId ?? null,
        straightLineDistanceMeters: target.straightLineDistanceMeters,
        roadDistanceMeters: hasRoadData ? entry.distanceMeters : null,
        roadDurationSeconds: hasRoadData ? entry.durationSeconds : null,
        routeProvider: hasRoadData ? 'OSRM' : 'HAVERSINE_FALLBACK_ESTIMATE',
        isFallbackEstimate: !hasRoadData,
      });

      estimates.set(target.hospitalId, persisted);
    }

    return {
      osrmAvailable: matrix.available,
      error: matrix.error,
      estimates,
    };
  }
}
