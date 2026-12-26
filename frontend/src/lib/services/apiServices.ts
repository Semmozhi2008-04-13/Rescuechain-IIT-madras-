import { apiClient, type ApiEnvelope } from '../apiClient';
import type { AmbulanceWithLocation } from '../gpsTypes';
import type {
  AssignmentRecord,
  AuditLogRecord,
  AuthUser,
  CapabilityCatalogItem,
  ClinicalRequirementRecord,
  HospitalDetail,
  HospitalSummary,
  IncidentDetail,
  IncidentSummary,
  OverpassSearchResult,
  RecommendationRunResult,
  ReferralDetail,
  ReferralRecord,
  RoleCode,
  TransferRecord,
  VerificationRecord,
} from './contracts';

export const incidentsService = {
  async list(params?: { status?: string; page?: number; limit?: number }): Promise<IncidentSummary[]> {
    const res = await apiClient.get<ApiEnvelope<IncidentSummary[]>>('/incidents', {
      params: { page: 1, limit: 50, ...params },
    });
    return res.data.data;
  },

  async getById(id: string): Promise<IncidentDetail> {
    const res = await apiClient.get<ApiEnvelope<IncidentDetail>>(`/incidents/${id}`);
    return res.data.data;
  },

  async create(payload: {
    incidentType: string;
    severityLevel: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'LOW';
    latitude: number;
    longitude: number;
    addressSummary: string;
    landmark?: string | null;
    callerSummary?: string | null;
    patientCount: number;
    patientAgeGroup?: 'NEONATE' | 'INFANT' | 'PEDIATRIC' | 'ADULT' | 'ELDERLY' | 'UNKNOWN' | null;
    patientSexCode?: 'F' | 'M' | 'O' | 'UNKNOWN' | null;
    isSimulated?: boolean;
  }): Promise<IncidentDetail> {
    const res = await apiClient.post<ApiEnvelope<IncidentDetail>>('/incidents', payload);
    return res.data.data;
  },

  async assignAmbulance(incidentId: string, ambulanceId: string): Promise<AssignmentRecord> {
    const res = await apiClient.post<ApiEnvelope<AssignmentRecord>>(
      `/incidents/${incidentId}/assign-ambulance`,
      { ambulanceId, isPrimary: true },
    );
    return res.data.data;
  },

  async reassignAmbulance(
    incidentId: string,
    newAmbulanceId: string,
    reason: string,
  ): Promise<{ previousAssignment: AssignmentRecord | null; newAssignment: AssignmentRecord }> {
    const res = await apiClient.post<
      ApiEnvelope<{ previousAssignment: AssignmentRecord | null; newAssignment: AssignmentRecord }>
    >(`/incidents/${incidentId}/reassign-ambulance`, { newAmbulanceId, reason });
    return res.data.data;
  },

  async updateAssignmentStatus(
    assignmentId: string,
    status: string,
    reason?: string,
  ): Promise<AssignmentRecord> {
    const res = await apiClient.patch<ApiEnvelope<AssignmentRecord>>(
      `/assignments/${assignmentId}/status`,
      { status, ...(reason ? { reason } : {}) },
    );
    return res.data.data;
  },

  async updateStatus(
    incidentId: string,
    status: string,
    reason?: string,
  ): Promise<IncidentDetail> {
    const res = await apiClient.patch<ApiEnvelope<IncidentDetail>>(
      `/incidents/${incidentId}/status`,
      { status, ...(reason ? { reason } : {}) },
    );
    return res.data.data;
  },

  async getClinicalRequirements(incidentId: string): Promise<ClinicalRequirementRecord | null> {
    const res = await apiClient.get<
      ApiEnvelope<{ current?: ClinicalRequirementRecord | null } | ClinicalRequirementRecord | null>
    >(`/incidents/${incidentId}/clinical-requirements`);
    const data = res.data.data;
    if (!data) return null;
    if (typeof data === 'object' && 'current' in data) return data.current ?? null;
    return data as ClinicalRequirementRecord;
  },

  async submitClinicalRequirements(
    incidentId: string,
    payload: {
      consciousnessLevel: 'ALERT' | 'VERBAL' | 'PAIN' | 'UNRESPONSIVE' | 'UNKNOWN';
      airwayConcern: boolean;
      oxygenRequired: boolean;
      ventilatorLikelyNeeded: boolean;
      stabilizationNotes?: string;
      requiredCapabilities: Array<{
        capabilityId: string;
        priority: 'MANDATORY' | 'PREFERRED';
      }>;
    },
  ) {
    const res = await apiClient.post<ApiEnvelope<unknown>>(
      `/incidents/${incidentId}/clinical-requirements`,
      payload,
    );
    return res.data.data;
  },

  async getVerifications(incidentId: string): Promise<VerificationRecord[]> {
    const res = await apiClient.get<ApiEnvelope<VerificationRecord[]>>(
      `/incidents/${incidentId}/verifications`,
    );
    return res.data.data;
  },

  async recordVerification(
    incidentId: string,
    payload: {
      hospitalId: string;
      contactPersonName?: string;
      contactPhoneUsed?: string;
      sourceType: 'PHONE_VERIFICATION' | 'SIMULATED_RESPONSE';
      responseStatus:
        | 'CONFIRMED_READY'
        | 'CONDITIONALLY_READY'
        | 'NOT_READY'
        | 'UNREACHABLE'
        | 'PENDING_CALLBACK';
      contactNotes: string;
      checklist: Array<{ itemCode: string; result: 'YES' | 'NO' | 'UNCERTAIN' | 'NOT_APPLICABLE' }>;
    },
  ): Promise<VerificationRecord> {
    const res = await apiClient.post<ApiEnvelope<VerificationRecord>>(
      `/incidents/${incidentId}/verifications`,
      payload,
    );
    return res.data.data;
  },

  async runRecommendations(
    incidentId: string,
    searchRadiusMeters = 25000,
    originType: 'INCIDENT_SCENE' | 'AMBULANCE_CURRENT' = 'AMBULANCE_CURRENT',
  ): Promise<RecommendationRunResult> {
    const res = await apiClient.post<ApiEnvelope<RecommendationRunResult>>(
      `/incidents/${incidentId}/recommendations`,
      { searchRadiusMeters, originType },
    );
    return res.data.data;
  },

  async selectDestination(
    incidentId: string,
    payload: {
      hospitalId: string;
      referralId?: string | null;
      rationale: string;
      overrideAcknowledged?: boolean;
      overrideJustification?: string;
      withdrawOtherReferrals?: boolean;
    },
  ) {
    const res = await apiClient.post<ApiEnvelope<unknown>>(
      `/incidents/${incidentId}/select-destination`,
      payload,
    );
    return res.data.data;
  },
};

export const ambulancesService = {
  async list(): Promise<AmbulanceWithLocation[]> {
    const res = await apiClient.get<ApiEnvelope<AmbulanceWithLocation[]>>('/ambulances', {
      params: { page: 1, limit: 100 },
    });
    return res.data.data;
  },

  async listAvailable(): Promise<AmbulanceWithLocation[]> {
    const res = await apiClient.get<ApiEnvelope<AmbulanceWithLocation[]>>('/ambulances/available');
    return res.data.data;
  },

  async getMyActive(): Promise<AmbulanceWithLocation> {
    const res = await apiClient.get<ApiEnvelope<AmbulanceWithLocation>>('/ambulances/my-active');
    return res.data.data;
  },

  async create(payload: {
    vehicleNumber: string;
    callSign: string;
    ambulanceType: 'BLS' | 'ALS' | 'MICU' | 'NEONATAL' | 'PATIENT_TRANSPORT';
    homeStationName: string;
    isSimulated?: boolean;
  }) {
    const res = await apiClient.post<ApiEnvelope<AmbulanceWithLocation>>('/ambulances', payload);
    return res.data.data;
  },
};

export const hospitalsService = {
  async list(): Promise<HospitalSummary[]> {
    const res = await apiClient.get<ApiEnvelope<HospitalSummary[]>>('/hospitals', {
      params: { page: 1, limit: 100 },
    });
    return res.data.data;
  },

  async getById(id: string): Promise<HospitalDetail> {
    const res = await apiClient.get<ApiEnvelope<HospitalDetail>>(`/hospitals/${id}`);
    return res.data.data;
  },

  async listCapabilities(): Promise<CapabilityCatalogItem[]> {
    const res = await apiClient.get<ApiEnvelope<CapabilityCatalogItem[]>>('/capabilities');
    return res.data.data;
  },

  async discoverOsmNearby(
    lat: number,
    lng: number,
    radiusMeters = 10000,
  ): Promise<OverpassSearchResult> {
    const res = await apiClient.get<ApiEnvelope<OverpassSearchResult>>('/hospitals/osm-nearby', {
      params: { lat, lng, radiusMeters },
      timeout: 15_000,
    });
    return res.data.data;
  },

  async create(payload: {
    code: string;
    name: string;
    facilityType: string;
    addressLine: string;
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    emergencyPhone: string;
    traumaLevel: string;
    isSimulated?: boolean;
  }): Promise<HospitalDetail> {
    const res = await apiClient.post<ApiEnvelope<HospitalDetail>>('/hospitals', payload);
    return res.data.data;
  },
};

export const referralsService = {
  async list(params?: { incidentId?: string; hospitalId?: string }): Promise<ReferralRecord[]> {
    const res = await apiClient.get<ApiEnvelope<ReferralRecord[]>>('/referrals', { params });
    return res.data.data;
  },

  async getById(id: string): Promise<ReferralDetail> {
    const res = await apiClient.get<ApiEnvelope<ReferralDetail>>(`/referrals/${id}`);
    return res.data.data;
  },

  async create(payload: {
    incidentId: string;
    hospitalId: string;
    sendImmediately?: boolean;
    notes?: string;
  }): Promise<ReferralDetail> {
    const res = await apiClient.post<ApiEnvelope<ReferralDetail>>('/referrals', payload);
    return res.data.data;
  },

  async send(id: string): Promise<ReferralDetail> {
    const res = await apiClient.post<ApiEnvelope<ReferralDetail>>(`/referrals/${id}/send`, {});
    return res.data.data;
  },

  async respond(
    id: string,
    payload: {
      response: 'VIEWED' | 'ACCEPTED' | 'CONDITIONALLY_ACCEPTED' | 'REJECTED';
      notes?: string;
      rejectionReason?: string;
      isSimulated?: boolean;
    },
  ): Promise<ReferralDetail> {
    const res = await apiClient.post<ApiEnvelope<ReferralDetail>>(
      `/referrals/${id}/respond`,
      payload,
    );
    return res.data.data;
  },

  async listTransfers(incidentId?: string): Promise<TransferRecord[]> {
    const res = await apiClient.get<ApiEnvelope<TransferRecord[]>>('/transfers', {
      params: incidentId ? { incidentId } : undefined,
    });
    return res.data.data;
  },

  async createTransfer(payload: {
    incidentId: string;
    referralId: string;
    toHospitalId: string;
    fromHospitalId?: string | null;
    transferType: 'PRIMARY_TRANSPORT' | 'INTER_HOSPITAL';
    handoverNotes?: string;
    isSimulated?: boolean;
  }): Promise<TransferRecord> {
    const res = await apiClient.post<ApiEnvelope<TransferRecord>>('/transfers', payload);
    return res.data.data;
  },

  async updateTransferStatus(
    id: string,
    status: string,
    reason?: string,
  ): Promise<TransferRecord> {
    const res = await apiClient.patch<ApiEnvelope<TransferRecord>>(`/transfers/${id}/status`, {
      status,
      ...(reason ? { reason } : {}),
    });
    return res.data.data;
  },
};

export const adminService = {
  async listUsers(): Promise<AuthUser[]> {
    const res = await apiClient.get<ApiEnvelope<AuthUser[]>>('/users', {
      params: { page: 1, limit: 100 },
    });
    return res.data.data;
  },

  async createUser(payload: {
    email: string;
    fullName: string;
    password: string;
    roleCodes: RoleCode[];
    hospitalId?: string | null;
  }): Promise<AuthUser> {
    const res = await apiClient.post<ApiEnvelope<AuthUser>>('/users', payload);
    return res.data.data;
  },

  async toggleUserActive(id: string, isActive: boolean): Promise<AuthUser> {
    const res = await apiClient.patch<ApiEnvelope<AuthUser>>(`/users/${id}`, { isActive });
    return res.data.data;
  },

  async listAuditLogs(params?: { action?: string; outcome?: string }): Promise<AuditLogRecord[]> {
    const res = await apiClient.get<ApiEnvelope<AuditLogRecord[]>>('/audit-logs', {
      params: { page: 1, limit: 50, ...params },
    });
    return res.data.data;
  },
};

export interface DemoSimulatorStatus {
  running: boolean;
  tickCount: number;
  intervalMs: number;
  lastTickAt: string | null;
  activeAmbulanceCount: number;
}

export const demoSimulatorService = {
  async status(): Promise<DemoSimulatorStatus> {
    const res = await apiClient.get<ApiEnvelope<DemoSimulatorStatus>>('/demo-simulator/status');
    return res.data.data;
  },
  async start(): Promise<DemoSimulatorStatus> {
    const res = await apiClient.post<ApiEnvelope<DemoSimulatorStatus>>('/demo-simulator/start');
    return res.data.data;
  },
  async pause(): Promise<DemoSimulatorStatus> {
    const res = await apiClient.post<ApiEnvelope<DemoSimulatorStatus>>('/demo-simulator/pause');
    return res.data.data;
  },
  async reset(): Promise<DemoSimulatorStatus> {
    const res = await apiClient.post<ApiEnvelope<DemoSimulatorStatus>>('/demo-simulator/reset');
    return res.data.data;
  },
};
