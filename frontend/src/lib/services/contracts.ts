export type RoleCode =
  | 'ADMIN'
  | 'CONTROL_ROOM_OPERATOR'
  | 'AMBULANCE_DRIVER'
  | 'MEDICAL_STAFF'
  | 'HOSPITAL_REPRESENTATIVE'
  | 'EMERGENCY_COORDINATOR';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  hospitalId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  roles: RoleCode[];
  permissions: string[];
  canAuthorClinicalRequirements: boolean;
  activeAmbulanceId: string | null;
}

export interface IncidentSummary {
  id: string;
  incidentCode: string;
  incidentType: string;
  severityLevel: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';
  status: string;
  latitude: number;
  longitude: number;
  addressSummary: string;
  landmark?: string | null;
  callerSummary?: string | null;
  patientCount: number;
  patientAgeGroup?: string | null;
  patientSexCode?: string | null;
  selectedHospitalId: string | null;
  selectedReferralId: string | null;
  isSimulated: boolean;
  createdAt: string;
}

export interface ClinicalRequirementRecord {
  id: string;
  incidentId: string;
  versionNumber: number;
  isCurrent: boolean;
  authorRoleCode: string;
  consciousnessLevel: string;
  airwayConcern: boolean;
  oxygenRequired: boolean;
  ventilatorLikelyNeeded: boolean;
  stabilizationNotes: string | null;
  clinicalSummary: string | null;
  createdAt: string;
  requiredCapabilities: Array<{
    capabilityId: string;
    capabilityCode?: string;
    capabilityName?: string;
    priority: 'MANDATORY' | 'PREFERRED';
  }>;
}

export interface AssignmentRecord {
  id: string;
  incidentId: string;
  ambulanceId: string;
  ambulanceCallSign?: string;
  ambulanceType?: string;
  isPrimary: boolean;
  status: string;
  assignedAt: string;
  cancelledReason: string | null;
}

export interface IncidentDetail extends IncidentSummary {
  activePrimaryAssignment: AssignmentRecord | null;
  assignments: AssignmentRecord[];
  statusHistory: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    reason: string | null;
    changedAt: string;
  }>;
}

export interface HospitalSummary {
  id: string;
  code: string;
  name: string;
  facilityType: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  emergencyPhone: string;
  traumaLevel: string;
  is24x7: boolean;
  isActive: boolean;
  isSimulated: boolean;
}

export interface OsmHospitalResult {
  osmId: string;
  osmType: 'node' | 'way' | 'relation';
  name: string;
  latitude: number;
  longitude: number;
  address: string;
  phone: string | null;
  website: string | null;
  healthcareType: string | null;
  emergencyTag: string | null;
  specialties: string[];
  openingHours: string | null;
  straightLineDistanceMeters: number;
  dataSource: 'OPENSTREETMAP_OVERPASS';
  liveReadinessStatus: 'UNKNOWN';
  requiresPhoneVerification: true;
  disclaimer: string;
}

export interface OverpassSearchResult {
  available: boolean;
  cached: boolean;
  radiusMeters: number;
  attribution: string;
  disclaimer: string;
  hospitals: OsmHospitalResult[];
  error?: string;
}

export interface HospitalDetail extends HospitalSummary {
  readinessNotice: 'NOT_VERIFIED_LIVE';
  contacts: Array<{
    id: string;
    contactType: string;
    name: string;
    phone: string;
    availableHours: string;
    isPrimary: boolean;
  }>;
  capabilities: Array<{
    id: string;
    capabilityId: string;
    capabilityCode: string;
    capabilityName: string;
    capabilityLevel: string;
    serviceSchedule: string;
    isListedActive: boolean;
  }>;
  equipment: Array<{
    id: string;
    equipmentCode: string;
    equipmentName: string;
    category: string;
    declaredCount: number;
    isListedActive: boolean;
  }>;
  specialists: Array<{
    id: string;
    specialtyCode: string;
    specialtyName: string;
    declaredCount: number;
    onCallPolicy: string;
    isListedActive: boolean;
  }>;
}

export interface CapabilityCatalogItem {
  id: string;
  code: string;
  name: string;
  categoryCode: string;
  categoryName: string;
}

export interface VerificationRecord {
  id: string;
  incidentId: string;
  hospitalId: string;
  contactPersonName: string | null;
  contactPhoneUsed: string | null;
  sourceType: 'PHONE_VERIFICATION' | 'HOSPITAL_PORTAL' | 'SIMULATED_RESPONSE';
  isSimulated: boolean;
  responseStatus:
    | 'CONFIRMED_READY'
    | 'CONDITIONALLY_READY'
    | 'NOT_READY'
    | 'UNREACHABLE'
    | 'PENDING_CALLBACK';
  contactNotes: string;
  verifiedAt: string;
  freshness: 'FRESH' | 'STALE' | 'NONE';
  checklist: Array<{
    id: string;
    itemCode: string;
    result: string;
    detailNotes: string | null;
  }>;
}

export interface RankedRecommendationItem {
  hospital: HospitalSummary;
  category: 'VERIFIED_READY' | 'CONDITIONALLY_READY' | 'UNVERIFIED_OR_STALE' | 'NOT_READY' | 'EXCLUDED';
  eligibilityStatus: 'ELIGIBLE' | 'EXCLUDED_MISSING_CAPABILITY';
  evidenceTier: 1 | 2 | 3 | 4 | null;
  rankPosition: number | null;
  mandatoryMatchedCount: number;
  mandatoryTotalCount: number;
  missingMandatoryCodes: string[];
  straightLineDistanceMeters: number;
  roadDistanceMeters: number | null;
  roadDurationSeconds: number | null;
  routeProvider: string | null;
  isFallbackEstimate: boolean;
  latestVerificationId: string | null;
  verificationFreshness: 'FRESH' | 'STALE' | 'NONE';
  verificationResponseStatus: string | null;
  inclusionOrExclusionReason: string;
  requiresPhoneVerification: boolean;
}

export interface RecommendationRunResult {
  runId: string;
  incidentId: string;
  clinicalFilterApplied: boolean;
  searchRadiusMeters: number;
  readinessTtlMinutes: number;
  osrmAvailable: boolean;
  candidateCount: number;
  eligibleCount: number;
  verifiedReadyCount: number;
  warnings: string[];
  disclaimer: string;
  verifiedReady: RankedRecommendationItem[];
  conditionallyReady: RankedRecommendationItem[];
  unverifiedOrStale: RankedRecommendationItem[];
  notReady: RankedRecommendationItem[];
  excluded: RankedRecommendationItem[];
  createdAt: string;
}

export interface ReferralRecord {
  id: string;
  referralCode: string;
  incidentId: string;
  hospitalId: string;
  status: string;
  isSimulatedHospitalResponse: boolean;
  etaMinutesAtCreation: number | null;
  hospitalResponseNotes: string | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralDetail extends ReferralRecord {
  events: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    actorType: string;
    notes: string | null;
    isSimulated: boolean;
    occurredAt: string;
  }>;
}

export interface TransferRecord {
  id: string;
  transferCode: string;
  incidentId: string;
  referralId: string;
  fromHospitalId: string | null;
  toHospitalId: string;
  transferType: 'PRIMARY_TRANSPORT' | 'INTER_HOSPITAL';
  status: string;
  handoverNotes: string | null;
  isSimulated: boolean;
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  request_id: string | null;
  actor_user_id: string | null;
  actor_roles: string[];
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  metadata: Record<string, unknown>;
  created_at: string;
}

export function getHomeRouteForRoles(roles: readonly RoleCode[]): string {
  if (roles.includes('ADMIN')) return '/admin';
  if (roles.includes('CONTROL_ROOM_OPERATOR')) return '/control-room';
  if (roles.includes('EMERGENCY_COORDINATOR')) return '/coordination';
  if (roles.includes('MEDICAL_STAFF') || roles.includes('AMBULANCE_DRIVER')) return '/ambulance';
  if (roles.includes('HOSPITAL_REPRESENTATIVE')) return '/hospital';
  return '/login';
}

export function extractApiErrorMessage(error: unknown, fallback = 'Request failed'): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'response' in error &&
    typeof (error as { response?: unknown }).response === 'object'
  ) {
    const resp = (error as { response?: { data?: { error?: { message?: string } } } }).response;
    const msg = resp?.data?.error?.message;
    if (msg) return msg;
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
