export const SEVERITY_LEVELS = ['CRITICAL', 'HIGH', 'MODERATE', 'LOW'] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

export const INCIDENT_STATUSES = [
  'REPORTED',
  'AMBULANCE_ASSIGNED',
  'EN_ROUTE_TO_SCENE',
  'ON_SCENE',
  'COORDINATING_DESTINATION',
  'DESTINATION_SELECTED',
  'EN_ROUTE_TO_HOSPITAL',
  'ARRIVED_AT_HOSPITAL',
  'HANDOVER_COMPLETE',
  'CLOSED',
  'CANCELLED',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const ASSIGNMENT_STATUSES = [
  'ASSIGNED',
  'ACCEPTED',
  'EN_ROUTE_TO_SCENE',
  'ON_SCENE',
  'TRANSPORTING',
  'ARRIVED_AT_HOSPITAL',
  'HANDOVER_COMPLETE',
  'COMPLETED',
  'REASSIGNED',
  'CANCELLED',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const TERMINAL_ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = [
  'COMPLETED',
  'REASSIGNED',
  'CANCELLED',
];

export const PATIENT_AGE_GROUPS = [
  'NEONATE',
  'INFANT',
  'PEDIATRIC',
  'ADULT',
  'ELDERLY',
  'UNKNOWN',
] as const;
export type PatientAgeGroup = (typeof PATIENT_AGE_GROUPS)[number];

export const PATIENT_SEX_CODES = ['F', 'M', 'O', 'UNKNOWN'] as const;
export type PatientSexCode = (typeof PATIENT_SEX_CODES)[number];

export const ALLOWED_INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  REPORTED: ['AMBULANCE_ASSIGNED', 'CANCELLED'],
  AMBULANCE_ASSIGNED: ['EN_ROUTE_TO_SCENE', 'COORDINATING_DESTINATION', 'CANCELLED'],
  EN_ROUTE_TO_SCENE: ['ON_SCENE', 'COORDINATING_DESTINATION', 'CANCELLED'],
  ON_SCENE: ['COORDINATING_DESTINATION', 'DESTINATION_SELECTED', 'CANCELLED'],
  COORDINATING_DESTINATION: ['DESTINATION_SELECTED', 'CANCELLED'],
  DESTINATION_SELECTED: ['EN_ROUTE_TO_HOSPITAL', 'COORDINATING_DESTINATION', 'CANCELLED'],
  EN_ROUTE_TO_HOSPITAL: ['ARRIVED_AT_HOSPITAL', 'COORDINATING_DESTINATION'],
  ARRIVED_AT_HOSPITAL: ['HANDOVER_COMPLETE'],
  HANDOVER_COMPLETE: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

export const ALLOWED_ASSIGNMENT_TRANSITIONS: Record<AssignmentStatus, readonly AssignmentStatus[]> = {
  ASSIGNED: ['ACCEPTED', 'EN_ROUTE_TO_SCENE', 'REASSIGNED', 'CANCELLED'],
  ACCEPTED: ['EN_ROUTE_TO_SCENE', 'REASSIGNED', 'CANCELLED'],
  EN_ROUTE_TO_SCENE: ['ON_SCENE', 'REASSIGNED', 'CANCELLED'],
  ON_SCENE: ['TRANSPORTING', 'REASSIGNED', 'CANCELLED'],
  TRANSPORTING: ['ARRIVED_AT_HOSPITAL', 'REASSIGNED', 'CANCELLED'],
  ARRIVED_AT_HOSPITAL: ['HANDOVER_COMPLETE'],
  HANDOVER_COMPLETE: ['COMPLETED'],
  COMPLETED: [],
  REASSIGNED: [],
  CANCELLED: [],
};

export interface IncidentRecord {
  id: string;
  incidentCode: string;
  incidentType: string;
  severityLevel: SeverityLevel;
  status: IncidentStatus;
  latitude: number;
  longitude: number;
  addressSummary: string;
  landmark: string | null;
  callerSummary: string | null;
  patientCount: number;
  patientAgeGroup: PatientAgeGroup | null;
  patientSexCode: PatientSexCode | null;
  selectedHospitalId: string | null;
  selectedReferralId: string | null;
  destinationSelectedBy: string | null;
  destinationSelectedAt: string | null;
  destinationSelectionRationale: string | null;
  createdBy: string;
  isSimulated: boolean;
  closedAt: string | null;
  cancelledReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentStatusHistoryRecord {
  id: string;
  incidentId: string;
  fromStatus: IncidentStatus | null;
  toStatus: IncidentStatus;
  changedBy: string;
  reason: string | null;
  metadata: Record<string, unknown>;
  changedAt: string;
}

export interface AmbulanceAssignmentRecord {
  id: string;
  incidentId: string;
  ambulanceId: string;
  ambulanceCallSign?: string;
  ambulanceType?: string;
  isPrimary: boolean;
  status: AssignmentStatus;
  assignedBy: string;
  assignedAt: string;
  acceptedAt: string | null;
  enRouteToSceneAt: string | null;
  onSceneAt: string | null;
  transportingAt: string | null;
  arrivedAtHospitalAt: string | null;
  handoverCompletedAt: string | null;
  completedAt: string | null;
  cancelledReason: string | null;
  updatedAt: string;
}

export interface IncidentDetail extends IncidentRecord {
  activePrimaryAssignment: AmbulanceAssignmentRecord | null;
  assignments: AmbulanceAssignmentRecord[];
  statusHistory: IncidentStatusHistoryRecord[];
}

export interface ListIncidentsQuery {
  page: number;
  limit: number;
  status?: IncidentStatus;
  severityLevel?: SeverityLevel;
  search?: string;
}

export interface CreateIncidentInput {
  incidentType: string;
  severityLevel: SeverityLevel;
  latitude: number;
  longitude: number;
  addressSummary: string;
  landmark?: string | null;
  callerSummary?: string | null;
  patientCount?: number;
  patientAgeGroup?: PatientAgeGroup | null;
  patientSexCode?: PatientSexCode | null;
  isSimulated?: boolean;
}

export interface UpdateIncidentStatusInput {
  status: IncidentStatus;
  reason?: string;
}

export interface AssignAmbulanceInput {
  ambulanceId: string;
  isPrimary?: boolean;
}

export interface ReassignAmbulanceInput {
  newAmbulanceId: string;
  previousAssignmentId?: string;
  reason: string;
  isPrimary?: boolean;
}

export interface UpdateAssignmentStatusInput {
  status: AssignmentStatus;
  reason?: string;
}

export function isIncidentTransitionAllowed(from: IncidentStatus, to: IncidentStatus): boolean {
  return ALLOWED_INCIDENT_TRANSITIONS[from].includes(to);
}

export function isAssignmentTransitionAllowed(
  from: AssignmentStatus,
  to: AssignmentStatus,
): boolean {
  return ALLOWED_ASSIGNMENT_TRANSITIONS[from].includes(to);
}
