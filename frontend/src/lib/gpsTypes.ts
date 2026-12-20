export type GpsSource = 'BROWSER_GPS' | 'DEVICE_GPS' | 'SIMULATED_GPS';
export type LocationFreshness = 'FRESH' | 'STALE' | 'OFFLINE' | 'NO_SIGNAL';

export interface AmbulanceLocationSnapshot {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  headingDegrees: number | null;
  source: GpsSource;
  isSimulated: boolean;
  recordedAt: string;
  receivedAt: string;
  freshness: LocationFreshness;
  ageSeconds: number | null;
}

export interface AmbulanceWithLocation {
  id: string;
  vehicleNumber: string;
  callSign: string;
  ambulanceType: string;
  status: string;
  isActive: boolean;
  isSimulated: boolean;
  currentLocation: AmbulanceLocationSnapshot | null;
}

export interface AmbulanceLocationBroadcastEvent {
  ambulanceId: string;
  callSign: string;
  incidentId: string | null;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  headingDegrees: number | null;
  source: GpsSource;
  isSimulated: boolean;
  freshness: LocationFreshness;
  recordedAt: string;
  receivedAt: string;
}

export const FRESH_THRESHOLD_SECONDS = 30;
export const STALE_THRESHOLD_SECONDS = 120;

export function getClientLocationFreshness(recordedAt: string | null | undefined): {
  freshness: LocationFreshness;
  ageSeconds: number | null;
} {
  if (!recordedAt) return { freshness: 'NO_SIGNAL', ageSeconds: null };
  const ms = new Date(recordedAt).getTime();
  if (Number.isNaN(ms)) return { freshness: 'NO_SIGNAL', ageSeconds: null };
  const ageSeconds = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (ageSeconds <= FRESH_THRESHOLD_SECONDS) return { freshness: 'FRESH', ageSeconds };
  if (ageSeconds <= STALE_THRESHOLD_SECONDS) return { freshness: 'STALE', ageSeconds };
  return { freshness: 'OFFLINE', ageSeconds };
}
