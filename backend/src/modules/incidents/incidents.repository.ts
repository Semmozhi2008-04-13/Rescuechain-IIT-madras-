import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  AmbulanceAssignmentRecord,
  AssignmentStatus,
  CreateIncidentInput,
  IncidentRecord,
  IncidentStatus,
  IncidentStatusHistoryRecord,
  ListIncidentsQuery,
  PatientAgeGroup,
  PatientSexCode,
  SeverityLevel,
} from './incidents.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface RawIncidentRow {
  id: string;
  incident_code: string;
  incident_type: string;
  severity_level: SeverityLevel;
  status: IncidentStatus;
  lat: number;
  lng: number;
  address_summary: string;
  landmark: string | null;
  caller_summary: string | null;
  patient_count: number;
  patient_age_group: PatientAgeGroup | null;
  patient_sex_code: PatientSexCode | null;
  selected_hospital_id: string | null;
  selected_referral_id: string | null;
  destination_selected_by: string | null;
  destination_selected_at: string | null;
  destination_selection_rationale: string | null;
  created_by: string;
  is_simulated: boolean;
  closed_at: string | null;
  cancelled_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface RawAssignmentRow {
  id: string;
  incident_id: string;
  ambulance_id: string;
  ambulance_call_sign?: string;
  ambulance_type?: string;
  is_primary: boolean;
  status: AssignmentStatus;
  assigned_by: string;
  assigned_at: string;
  accepted_at: string | null;
  en_route_to_scene_at: string | null;
  on_scene_at: string | null;
  transporting_at: string | null;
  arrived_at_hospital_at: string | null;
  handover_completed_at: string | null;
  completed_at: string | null;
  cancelled_reason: string | null;
  updated_at: string;
}

const INCIDENT_SELECT_SQL = `
  SELECT
    i.id,
    i.incident_code,
    i.incident_type,
    i.severity_level,
    i.status,
    ST_Y(i.location::geometry) AS lat,
    ST_X(i.location::geometry) AS lng,
    i.address_summary,
    i.landmark,
    i.caller_summary,
    i.patient_count,
    i.patient_age_group,
    i.patient_sex_code,
    i.selected_hospital_id,
    i.selected_referral_id,
    i.destination_selected_by,
    i.destination_selected_at::text,
    i.destination_selection_rationale,
    i.created_by,
    i.is_simulated,
    i.closed_at::text,
    i.cancelled_reason,
    i.created_at::text,
    i.updated_at::text
  FROM incidents i
`;

function mapIncidentRow(row: RawIncidentRow): IncidentRecord {
  return {
    id: row.id,
    incidentCode: row.incident_code,
    incidentType: row.incident_type,
    severityLevel: row.severity_level,
    status: row.status,
    latitude: Number(row.lat),
    longitude: Number(row.lng),
    addressSummary: row.address_summary,
    landmark: row.landmark,
    callerSummary: row.caller_summary,
    patientCount: row.patient_count,
    patientAgeGroup: row.patient_age_group,
    patientSexCode: row.patient_sex_code,
    selectedHospitalId: row.selected_hospital_id,
    selectedReferralId: row.selected_referral_id,
    destinationSelectedBy: row.destination_selected_by,
    destinationSelectedAt: row.destination_selected_at,
    destinationSelectionRationale: row.destination_selection_rationale,
    createdBy: row.created_by,
    isSimulated: row.is_simulated,
    closedAt: row.closed_at,
    cancelledReason: row.cancelled_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAssignmentRow(row: RawAssignmentRow): AmbulanceAssignmentRecord {
  return {
    id: row.id,
    incidentId: row.incident_id,
    ambulanceId: row.ambulance_id,
    ...(row.ambulance_call_sign !== undefined ? { ambulanceCallSign: row.ambulance_call_sign } : {}),
    ...(row.ambulance_type !== undefined ? { ambulanceType: row.ambulance_type } : {}),
    isPrimary: row.is_primary,
    status: row.status,
    assignedBy: row.assigned_by,
    assignedAt: row.assigned_at,
    acceptedAt: row.accepted_at,
    enRouteToSceneAt: row.en_route_to_scene_at,
    onSceneAt: row.on_scene_at,
    transportingAt: row.transporting_at,
    arrivedAtHospitalAt: row.arrived_at_hospital_at,
    handoverCompletedAt: row.handover_completed_at,
    completedAt: row.completed_at,
    cancelledReason: row.cancelled_reason,
    updatedAt: row.updated_at,
  };
}

const ASSIGNMENT_TIMESTAMP_COLUMN: Partial<Record<AssignmentStatus, string>> = {
  ACCEPTED: 'accepted_at',
  EN_ROUTE_TO_SCENE: 'en_route_to_scene_at',
  ON_SCENE: 'on_scene_at',
  TRANSPORTING: 'transporting_at',
  ARRIVED_AT_HOSPITAL: 'arrived_at_hospital_at',
  HANDOVER_COMPLETE: 'handover_completed_at',
  COMPLETED: 'completed_at',
};

export function generateIncidentCode(): string {
  const year = new Date().getUTCFullYear();
  const suffix = randomBytes(3).toString('hex').toUpperCase();
  return `INC-${year}-${suffix}`;
}

export interface IncidentListScope {
  seeAll: boolean;
  crewUserId?: string;
  hospitalId?: string | null;
}

export class IncidentsRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async create(
    input: CreateIncidentInput,
    createdBy: string,
    client: DbExecutor,
  ): Promise<IncidentRecord> {
    const incidentCode = generateIncidentCode();
    const result = await client.query<RawIncidentRow>(
      `
      INSERT INTO incidents (
        incident_code, incident_type, severity_level, status, location,
        address_summary, landmark, caller_summary, patient_count,
        patient_age_group, patient_sex_code, created_by, is_simulated
      )
      VALUES (
        $1, $2, $3, 'REPORTED', ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
        $6, $7, $8, $9, $10, $11, $12, $13
      )
      RETURNING
        id, incident_code, incident_type, severity_level, status,
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        address_summary, landmark, caller_summary, patient_count,
        patient_age_group, patient_sex_code, selected_hospital_id,
        selected_referral_id, destination_selected_by, destination_selected_at::text,
        destination_selection_rationale, created_by, is_simulated,
        closed_at::text, cancelled_reason, created_at::text, updated_at::text
      `,
      [
        incidentCode,
        input.incidentType,
        input.severityLevel,
        input.longitude, // PostGIS: longitude FIRST
        input.latitude,  // PostGIS: latitude SECOND
        input.addressSummary,
        input.landmark ?? null,
        input.callerSummary ?? null,
        input.patientCount ?? 1,
        input.patientAgeGroup ?? null,
        input.patientSexCode ?? null,
        createdBy,
        input.isSimulated ?? false,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to insert incident');
    return mapIncidentRow(row);
  }

  async list(
    query: ListIncidentsQuery,
    scope: IncidentListScope,
  ): Promise<{ rows: IncidentRecord[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.status) {
      params.push(query.status);
      conditions.push(`i.status = $${params.length}`);
    }
    if (query.severityLevel) {
      params.push(query.severityLevel);
      conditions.push(`i.severity_level = $${params.length}`);
    }
    if (query.search) {
      params.push(`%${query.search}%`);
      conditions.push(`(i.incident_code ILIKE $${params.length} OR i.address_summary ILIKE $${params.length})`);
    }

    if (!scope.seeAll) {
      const scopeBranches: string[] = [];
      if (scope.crewUserId) {
        params.push(scope.crewUserId);
        scopeBranches.push(`EXISTS (
          SELECT 1 FROM ambulance_assignments aa
          JOIN ambulance_crew_assignments aca ON aca.ambulance_id = aa.ambulance_id
          WHERE aa.incident_id = i.id
            AND aca.user_id = $${params.length}
            AND aca.is_active = TRUE
            AND aa.status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
        )`);
      }
      if (scope.hospitalId) {
        params.push(scope.hospitalId);
        scopeBranches.push(`EXISTS (
          SELECT 1 FROM referrals r
          WHERE r.incident_id = i.id
            AND r.hospital_id = $${params.length}
            AND r.status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN')
        )`);
      }
      if (scopeBranches.length === 0) {
        return { rows: [], total: 0 };
      }
      conditions.push(`(${scopeBranches.join(' OR ')})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM incidents i ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const dataParams = [...params, query.limit, offset];
    const dataRes = await this.pool.query<RawIncidentRow>(
      `
      ${INCIDENT_SELECT_SQL}
      ${whereClause}
      ORDER BY i.created_at DESC
      LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return { rows: dataRes.rows.map(mapIncidentRow), total };
  }

  async findById(id: string, client?: DbExecutor): Promise<IncidentRecord | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawIncidentRow>(
      `${INCIDENT_SELECT_SQL} WHERE i.id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapIncidentRow(row) : null;
  }

  async findByIdForUpdate(id: string, client: DbExecutor): Promise<IncidentRecord | null> {
    const result = await client.query<RawIncidentRow>(
      `${INCIDENT_SELECT_SQL} WHERE i.id = $1 FOR UPDATE`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapIncidentRow(row) : null;
  }

  async updateStatus(
    id: string,
    status: IncidentStatus,
    cancelledReason: string | null,
    client: DbExecutor,
  ): Promise<IncidentRecord> {
    const result = await client.query<RawIncidentRow>(
      `
      UPDATE incidents
      SET
        status = $2,
        cancelled_reason = CASE WHEN $2 = 'CANCELLED' THEN $3 ELSE cancelled_reason END,
        closed_at = CASE WHEN $2 = 'CLOSED' THEN NOW() ELSE closed_at END
      WHERE id = $1
      RETURNING
        id, incident_code, incident_type, severity_level, status,
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        address_summary, landmark, caller_summary, patient_count,
        patient_age_group, patient_sex_code, selected_hospital_id,
        selected_referral_id, destination_selected_by, destination_selected_at::text,
        destination_selection_rationale, created_by, is_simulated,
        closed_at::text, cancelled_reason, created_at::text, updated_at::text
      `,
      [id, status, cancelledReason],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Incident not found during status update');
    return mapIncidentRow(row);
  }

  async insertStatusHistory(
    entry: {
      incidentId: string;
      fromStatus: IncidentStatus | null;
      toStatus: IncidentStatus;
      changedBy: string;
      reason?: string | null;
      metadata?: Record<string, unknown>;
    },
    client: DbExecutor,
  ): Promise<void> {
    await client.query(
      `
      INSERT INTO incident_status_history (
        incident_id, from_status, to_status, changed_by, reason, metadata
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      `,
      [
        entry.incidentId,
        entry.fromStatus,
        entry.toStatus,
        entry.changedBy,
        entry.reason ?? null,
        JSON.stringify(entry.metadata ?? {}),
      ],
    );
  }

  async getStatusHistory(incidentId: string): Promise<IncidentStatusHistoryRecord[]> {
    const result = await this.pool.query<{
      id: string;
      incident_id: string;
      from_status: IncidentStatus | null;
      to_status: IncidentStatus;
      changed_by: string;
      reason: string | null;
      metadata: Record<string, unknown>;
      changed_at: string;
    }>(
      `
      SELECT id, incident_id, from_status, to_status, changed_by, reason, metadata, changed_at::text
      FROM incident_status_history
      WHERE incident_id = $1
      ORDER BY changed_at ASC
      `,
      [incidentId],
    );
    return result.rows.map((r) => ({
      id: r.id,
      incidentId: r.incident_id,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      changedBy: r.changed_by,
      reason: r.reason,
      metadata: r.metadata,
      changedAt: r.changed_at,
    }));
  }

  async listAssignmentsByIncident(
    incidentId: string,
    client?: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<RawAssignmentRow>(
      `
      SELECT
        aa.*,
        a.call_sign AS ambulance_call_sign,
        a.ambulance_type AS ambulance_type,
        aa.assigned_at::text,
        aa.accepted_at::text,
        aa.en_route_to_scene_at::text,
        aa.on_scene_at::text,
        aa.transporting_at::text,
        aa.arrived_at_hospital_at::text,
        aa.handover_completed_at::text,
        aa.completed_at::text,
        aa.updated_at::text
      FROM ambulance_assignments aa
      JOIN ambulances a ON a.id = aa.ambulance_id
      WHERE aa.incident_id = $1
      ORDER BY aa.assigned_at DESC
      `,
      [incidentId],
    );
    return result.rows.map(mapAssignmentRow);
  }

  async findActiveAssignmentByAmbulance(
    ambulanceId: string,
    client: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord | null> {
    const result = await client.query<RawAssignmentRow>(
      `
      SELECT
        *, assigned_at::text, accepted_at::text, en_route_to_scene_at::text,
        on_scene_at::text, transporting_at::text, arrived_at_hospital_at::text,
        handover_completed_at::text, completed_at::text, updated_at::text
      FROM ambulance_assignments
      WHERE ambulance_id = $1
        AND status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
      LIMIT 1
      `,
      [ambulanceId],
    );
    const row = result.rows[0];
    return row ? mapAssignmentRow(row) : null;
  }

  async findActivePrimaryAssignment(
    incidentId: string,
    client: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord | null> {
    const result = await client.query<RawAssignmentRow>(
      `
      SELECT
        *, assigned_at::text, accepted_at::text, en_route_to_scene_at::text,
        on_scene_at::text, transporting_at::text, arrived_at_hospital_at::text,
        handover_completed_at::text, completed_at::text, updated_at::text
      FROM ambulance_assignments
      WHERE incident_id = $1
        AND is_primary = TRUE
        AND status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
      LIMIT 1
      `,
      [incidentId],
    );
    const row = result.rows[0];
    return row ? mapAssignmentRow(row) : null;
  }

  async findAssignmentByIdForUpdate(
    assignmentId: string,
    client: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord | null> {
    const result = await client.query<RawAssignmentRow>(
      `
      SELECT
        *, assigned_at::text, accepted_at::text, en_route_to_scene_at::text,
        on_scene_at::text, transporting_at::text, arrived_at_hospital_at::text,
        handover_completed_at::text, completed_at::text, updated_at::text
      FROM ambulance_assignments
      WHERE id = $1
      FOR UPDATE
      `,
      [assignmentId],
    );
    const row = result.rows[0];
    return row ? mapAssignmentRow(row) : null;
  }

  async insertAssignment(
    data: {
      incidentId: string;
      ambulanceId: string;
      isPrimary: boolean;
      assignedBy: string;
    },
    client: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord> {
    const result = await client.query<RawAssignmentRow>(
      `
      INSERT INTO ambulance_assignments (incident_id, ambulance_id, is_primary, status, assigned_by)
      VALUES ($1, $2, $3, 'ASSIGNED', $4)
      RETURNING
        *, assigned_at::text, accepted_at::text, en_route_to_scene_at::text,
        on_scene_at::text, transporting_at::text, arrived_at_hospital_at::text,
        handover_completed_at::text, completed_at::text, updated_at::text
      `,
      [data.incidentId, data.ambulanceId, data.isPrimary, data.assignedBy],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to create ambulance assignment');
    return mapAssignmentRow(row);
  }

  async updateAssignmentStatus(
    assignmentId: string,
    status: AssignmentStatus,
    reason: string | null,
    client: DbExecutor,
  ): Promise<AmbulanceAssignmentRecord> {
    const tsColumn = ASSIGNMENT_TIMESTAMP_COLUMN[status];
    const tsClause = tsColumn ? `, ${tsColumn} = NOW()` : '';
    const reasonClause =
      status === 'CANCELLED' || status === 'REASSIGNED' ? ', cancelled_reason = $3' : '';

    const params: unknown[] =
      status === 'CANCELLED' || status === 'REASSIGNED'
        ? [assignmentId, status, reason]
        : [assignmentId, status];

    const result = await client.query<RawAssignmentRow>(
      `
      UPDATE ambulance_assignments
      SET status = $2 ${tsClause} ${reasonClause}
      WHERE id = $1
      RETURNING
        *, assigned_at::text, accepted_at::text, en_route_to_scene_at::text,
        on_scene_at::text, transporting_at::text, arrived_at_hospital_at::text,
        handover_completed_at::text, completed_at::text, updated_at::text
      `,
      params,
    );
    const row = result.rows[0];
    if (!row) throw new Error('Assignment not found during status update');
    return mapAssignmentRow(row);
  }
}
