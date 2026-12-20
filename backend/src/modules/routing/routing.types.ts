export type RouteOriginType = 'INCIDENT_SCENE' | 'AMBULANCE_CURRENT';
export type RouteProvider = 'OSRM' | 'HAVERSINE_FALLBACK_ESTIMATE';

export interface RouteEstimateRecord {
  id: string;
  incidentId: string;
  hospitalId: string;
  originType: RouteOriginType;
  straightLineDistanceMeters: number;
  roadDistanceMeters: number | null;
  roadDurationSeconds: number | null;
  routeProvider: RouteProvider;
  isFallbackEstimate: boolean;
  trafficAware: false;
  calculatedAt: string;
}
