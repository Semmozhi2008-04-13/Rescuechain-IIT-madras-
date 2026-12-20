export const AMBULANCE_TYPES = ['BLS', 'ALS', 'MICU', 'NEONATAL', 'PATIENT_TRANSPORT'] as const;
export type AmbulanceType = (typeof AMBULANCE_TYPES)[number];

export const AMBULANCE_STATUSES = [
  'AVAILABLE',
  'ASSIGNED',
  'EN_ROUTE_TO_SCENE',
  'ON_SCENE',
  'EN_ROUTE_TO_HOSPITAL',
  'AT_HOSPITAL',
  'OUT_OF_SERVICE',
] as const;
export type AmbulanceStatus = (typeof AMBULANCE_STATUSES)[number];

export const CREW_ROLES = ['MEDICAL_STAFF', 'DRIVER'] as const;
export type CrewRole = (typeof CREW_ROLES)[number];

export const GPS_SOURCES = ['BROWSER_GPS', 'DEVICE_GPS', 'SIMULATED_GPS'] as const;
export type GpsSource = (typeof GPS_SOURCES)[number];

export type LocationFreshness = 'FRESH' | 'STALE' | 'OFFLINE' | 'NO_SIGNAL';

export const GPS_FRESH_THRESHOLD_SECONDS = 30;
export const GPS_STALE_THRESHOLD_SECONDS = 120;

export function computeLocationFreshness(
  recordedAt: string | null | undefined,
  nowMs = Date.now(),
): { freshness: LocationFreshness; ageSeconds: number | null } {
  if (!recordedAt) {
    return { freshness: 'NO_SIGNAL', ageSeconds: null };
  }
  const timestampMs = new Date(recordedAt).getTime();
  if (Number.isNaN(timestampMs)) {
    return { freshness: 'NO_SIGNAL', ageSeconds: null };
  }
  const ageSeconds = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (ageSeconds <= GPS_FRESH_THRESHOLD_SECONDS) {
    return { freshness: 'FRESH', ageSeconds };
  }
  if (ageSeconds <= GPS_STALE_THRESHOLD_SECONDS) {
    return { freshness: 'STALE', ageSeconds };
  }
  return { freshness: 'OFFLINE', ageSeconds };
}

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

export interface AmbulanceLocationHistoryRecord {
  id: string;
  ambulanceId: string;
  incidentId: string | null;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  headingDegrees: number | null;
  source: GpsSource;
  isSimulated: boolean;
  recordedAt: string;
  receivedAt: string;
  recordedByUserId: string | null;
}

export interface RecordGpsLocationInput {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  speedKmh?: number | null;
  headingDegrees?: number | null;
  source: GpsSource;
  isSimulated?: boolean;
  recordedAt: string;
}

export interface LocationHistoryQuery {
  page: number;
  limit: number;
  incidentId?: string;
  from?: string;
  to?: string;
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

export interface AmbulanceRecord {
  id: string;
  vehicleNumber: string;
  callSign: string;
  ambulanceType: AmbulanceType;
  homeStationName: string;
  homeLatitude: number | null;
  homeLongitude: number | null;
  status: AmbulanceStatus;
  isActive: boolean;
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AmbulanceWithLocation extends AmbulanceRecord {
  currentLocation: AmbulanceLocationSnapshot | null;
}

export interface CrewAssignmentRecord {
  id: string;
  ambulanceId: string;
  userId: string;
  userFullName?: string;
  crewRole: CrewRole;
  shiftStart: string;
  shiftEnd: string | null;
  isActive: boolean;
  assignedBy: string | null;
  createdAt: string;
}

export interface AmbulanceDetail extends AmbulanceWithLocation {
  activeCrew: CrewAssignmentRecord[];
}

export interface ListAmbulancesQuery {
  page: number;
  limit: number;
  status?: AmbulanceStatus;
  ambulanceType?: AmbulanceType;
  isActive?: boolean;
}

export interface CreateAmbulanceInput {
  vehicleNumber: string;
  callSign: string;
  ambulanceType: AmbulanceType;
  homeStationName: string;
  homeLatitude?: number | null;
  homeLongitude?: number | null;
  isSimulated?: boolean;
}

export interface UpdateAmbulanceInput {
  ambulanceType?: AmbulanceType;
  homeStationName?: string;
  status?: 'AVAILABLE' | 'OUT_OF_SERVICE';
  isActive?: boolean;
}

export interface AssignCrewInput {
  userId: string;
  crewRole: CrewRole;
}
