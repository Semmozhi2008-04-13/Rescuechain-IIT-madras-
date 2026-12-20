export const FACILITY_TYPES = [
  'TERTIARY',
  'SECONDARY',
  'PRIMARY',
  'SPECIALTY',
  'TRAUMA_CENTER',
  'CLINIC',
] as const;
export type FacilityType = (typeof FACILITY_TYPES)[number];

export const TRAUMA_LEVELS = ['LEVEL_1', 'LEVEL_2', 'LEVEL_3', 'BASIC', 'NONE'] as const;
export type TraumaLevel = (typeof TRAUMA_LEVELS)[number];

export const CONTACT_TYPES = [
  'EMERGENCY_DESK',
  'REFERRAL_DESK',
  'ICU_DESK',
  'CARDIOLOGY_ONCALL',
  'NEURO_ONCALL',
  'TRAUMA_DESK',
  'BLOOD_BANK',
  'ADMIN',
  'OTHER',
] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];

export const CAPABILITY_LEVELS = ['PRIMARY', 'SECONDARY', 'LIMITED'] as const;
export type CapabilityLevel = (typeof CAPABILITY_LEVELS)[number];

export const SERVICE_SCHEDULES = ['24X7', 'ON_CALL', 'SCHEDULED'] as const;
export type ServiceSchedule = (typeof SERVICE_SCHEDULES)[number];

export const ON_CALL_POLICIES = ['IN_HOUSE_24X7', 'ON_CALL', 'SCHEDULED', 'CONSULTANT'] as const;
export type OnCallPolicy = (typeof ON_CALL_POLICIES)[number];

export interface ClinicalCategoryRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  sortOrder: number;
  isActive: boolean;
}

export interface ClinicalCapabilityRecord {
  id: string;
  categoryId: string;
  categoryCode: string;
  categoryName: string;
  code: string;
  name: string;
  description: string;
  isActive: boolean;
}

export interface HospitalSummary {
  id: string;
  code: string;
  name: string;
  facilityType: FacilityType;
  addressLine: string;
  city: string;
  state: string;
  postalCode: string | null;
  latitude: number;
  longitude: number;
  emergencyPhone: string;
  switchboardPhone: string | null;
  traumaLevel: TraumaLevel;
  is24x7: boolean;
  isActive: boolean;
  isSimulated: boolean;
  directoryVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HospitalContactRecord {
  id: string;
  hospitalId: string;
  contactType: ContactType;
  name: string;
  phone: string;
  extension: string | null;
  availableHours: string;
  isPrimary: boolean;
  isActive: boolean;
}

export interface HospitalCapabilityRecord {
  id: string;
  hospitalId: string;
  capabilityId: string;
  capabilityCode: string;
  capabilityName: string;
  categoryCode: string;
  capabilityLevel: CapabilityLevel;
  serviceSchedule: ServiceSchedule;
  notes: string | null;
  isListedActive: boolean;
  updatedAt: string;
}

export interface HospitalEquipmentRecord {
  id: string;
  hospitalId: string;
  equipmentCode: string;
  equipmentName: string;
  category: string;
  declaredCount: number;
  notes: string | null;
  isListedActive: boolean;
  updatedAt: string;
}

export interface HospitalSpecialistRecord {
  id: string;
  hospitalId: string;
  specialtyCode: string;
  specialtyName: string;
  declaredCount: number;
  onCallPolicy: OnCallPolicy;
  notes: string | null;
  isListedActive: boolean;
  updatedAt: string;
}

export interface HospitalDetail extends HospitalSummary {
  readinessNotice: 'NOT_VERIFIED_LIVE';
  contacts: HospitalContactRecord[];
  capabilities: HospitalCapabilityRecord[];
  equipment: HospitalEquipmentRecord[];
  specialists: HospitalSpecialistRecord[];
}

export interface CapabilityMatchResult {
  eligible: boolean;
  matchedMandatoryCodes: string[];
  missingMandatoryCodes: string[];
  matchedPreferredCodes: string[];
}

/**
 * Pure filter-first capability matching helper.
 * A listed hospital capability establishes directory eligibility ONLY — never live operational readiness.
 */
export function evaluateHospitalCapabilityMatch(
  listedActiveCapabilityCodes: readonly string[],
  mandatoryCodes: readonly string[],
  preferredCodes: readonly string[] = [],
): CapabilityMatchResult {
  const listed = new Set(listedActiveCapabilityCodes.map((c) => c.toUpperCase()));
  const uniqueMandatory = [...new Set(mandatoryCodes.map((c) => c.toUpperCase()))];
  const uniquePreferred = [...new Set(preferredCodes.map((c) => c.toUpperCase()))];

  const matchedMandatoryCodes = uniqueMandatory.filter((code) => listed.has(code));
  const missingMandatoryCodes = uniqueMandatory.filter((code) => !listed.has(code));
  const matchedPreferredCodes = uniquePreferred.filter((code) => listed.has(code));

  return {
    eligible: missingMandatoryCodes.length === 0,
    matchedMandatoryCodes,
    missingMandatoryCodes,
    matchedPreferredCodes,
  };
}

export interface NearbyHospitalCandidate {
  hospital: HospitalSummary;
  straightLineDistanceMeters: number;
  listedCapabilityCodes: string[];
  match: CapabilityMatchResult;
  readinessNotice: 'NOT_VERIFIED_LIVE';
  distanceNotice: 'STRAIGHT_LINE_DISTANCE_NOT_ROAD_ETA';
}

export interface NearbyDiscoveryResult {
  origin: { latitude: number; longitude: number };
  radiusMeters: number;
  clinicalFilterApplied: boolean;
  mandatoryCapabilities: string[];
  preferredCapabilities: string[];
  eligible: NearbyHospitalCandidate[];
  excluded: NearbyHospitalCandidate[];
  disclaimer: string;
}

export interface ListHospitalsQuery {
  page: number;
  limit: number;
  city?: string;
  traumaLevel?: TraumaLevel;
  capabilityCode?: string;
  isActive?: boolean;
  search?: string;
}

export interface NearbyHospitalsQuery {
  lat: number;
  lng: number;
  radiusMeters: number;
  mandatoryCapabilities: string[];
  preferredCapabilities: string[];
}

export interface CreateHospitalInput {
  code: string;
  name: string;
  facilityType: FacilityType;
  addressLine: string;
  city: string;
  state: string;
  postalCode?: string | null;
  latitude: number;
  longitude: number;
  emergencyPhone: string;
  switchboardPhone?: string | null;
  traumaLevel?: TraumaLevel;
  is24x7?: boolean;
  isSimulated?: boolean;
}

export interface UpdateHospitalInput {
  name?: string;
  facilityType?: FacilityType;
  addressLine?: string;
  city?: string;
  state?: string;
  postalCode?: string | null;
  latitude?: number;
  longitude?: number;
  emergencyPhone?: string;
  switchboardPhone?: string | null;
  traumaLevel?: TraumaLevel;
  is24x7?: boolean;
  isActive?: boolean;
}

export interface UpsertHospitalCapabilitiesInput {
  items: Array<{
    capabilityId: string;
    capabilityLevel: CapabilityLevel;
    serviceSchedule: ServiceSchedule;
    notes?: string | null;
    isListedActive: boolean;
  }>;
}

export interface UpsertHospitalEquipmentInput {
  items: Array<{
    equipmentCode: string;
    equipmentName: string;
    category: string;
    declaredCount: number;
    notes?: string | null;
    isListedActive: boolean;
  }>;
}

export interface UpsertHospitalSpecialistsInput {
  items: Array<{
    specialtyCode: string;
    specialtyName: string;
    declaredCount: number;
    onCallPolicy: OnCallPolicy;
    notes?: string | null;
    isListedActive: boolean;
  }>;
}

export interface CreateHospitalContactInput {
  contactType: ContactType;
  name: string;
  phone: string;
  extension?: string | null;
  availableHours?: string;
  isPrimary?: boolean;
}

export interface UpdateHospitalContactInput {
  contactType?: ContactType;
  name?: string;
  phone?: string;
  extension?: string | null;
  availableHours?: string;
  isPrimary?: boolean;
  isActive?: boolean;
}
