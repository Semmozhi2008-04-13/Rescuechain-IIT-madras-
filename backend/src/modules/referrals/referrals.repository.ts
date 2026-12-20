import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  ReferralActorType,
  ReferralEventRecord,
  ReferralRecord,
  ReferralStatus,
  TransferRecord,
  TransferStatus,
  TransferType,
} from './referrals.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function makeCode(prefix: string): string {
  const year = new Date().getUTCFullYear();
  return `${prefix}-${year}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

interface RawReferralRow {
  id: string;
  referral_code: string;
  incident_id: string;
  hospital_id: string;
  clinical_requirement_id: string | null;
  verification_id: string | null;
  route_estimate_id: string | null;
  status: ReferralStatus;
  is_simulated_hospital_response: boolean;
  initiated_by: string;
  destination_selected_by: string | null;
  destination_selected_at: string | null;
  eta_minutes_at_creation: number | null;
  hospital_response_notes: string | null;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  expires_at: string | null;
  sent_at: string | null;
  responded_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawTransferRow {
  id: string;
  transfer_code: string;
  incident_id: string;
  referral_id: string;
  ambulance_id: string | null;
  from_hospital_id: string | null;
  to_hospital_id: string;
  transfer_type: TransferType;
  status: TransferStatus;
  initiated_by: string;
  handover_acknowledged_by: string | null;
  departed_at: string | null;
  arrived_at: string | null;
  handover_completed_at: string | null;
  aborted_reason: string | null;
  handover_notes: string | null;
  is_simulated: boolean;
  created_at: string;
  updated_at: string;
}

function mapReferral(row: RawReferralRow): ReferralRecord {
  return {
    id: row.id,
    referralCode: row.referral_code,
    incidentId: row.incident_id,
    hospitalId: row.hospital_id,
    clinicalRequirementId: row.clinical_requirement_id,
    verificationId: row.verification_id,
    routeEstimateId: row.route_estimate_id,
    status: row.status,
    isSimulatedHospitalResponse: row.is_simulated_hospital_response,
    initiatedBy: row.initiated_by,
    destinationSelectedBy: row.destination_selected_by,
    destinationSelectedAt: row.destination_selected_at,
    etaMinutesAtCreation: row.eta_minutes_at_creation,
    hospitalResponseNotes: row.hospital_response_notes,
    rejectionReason: row.rejection_reason,
    cancellationReason: row.cancellation_reason,
    expiresAt: row.expires_at,
    sentAt: row.sent_at,
    respondedAt: row.responded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapTransfer(row: RawTransferRow): TransferRecord {
  return {
    id: row.id,
    transferCode: row.transfer_code,
    incidentId: row.incident_id,
    referralId: row.referral_id,
    ambulanceId: row.ambulance_id,
    fromHospitalId: row.from_hospital_id,
    toHospitalId: row.to_hospital_id,
    transferType: row.transfer_type,
    status: row.status,
    initiatedBy: row.initiated_by,
    handoverAcknowledgedBy: row.handover_acknowledged_by,
    departedAt: row.departed_at,
    arrivedAt: row.arrived_at,
    handoverCompletedAt: row.handover_completed_at,
    abortedReason: row.aborted_reason,
    handoverNotes: row.handover_notes,
    isSimulated: row.is_simulated,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const REFERRAL_SELECT = `
  SELECT
    *, destination_selected_at::text, expires_at::text,
    sent_at::text, responded_at::text, created_at::text, updated_at::text
  FROM referrals
`;

const TRANSFER_SELECT = `
  SELECT
    *, departed_at::text, arrived_at::text, handover_completed_at::text,
    created_at::text, updated_at::text
  FROM transfer_records
`;

export class ReferralsRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async insertReferral(
    data: {
      incidentId: string;
      hospitalId: string;
      clinicalRequirementId?: string | null;
      verificationId?: string | null;
      routeEstimateId?: string | null;
      status: ReferralStatus;
      initiatedBy: string;
      etaMinutesAtCreation?: number | null;
      expiresAt?: Date | null;
    },
    client: DbExecutor,
  ): Promise<ReferralRecord> {
    const res = await client.query<RawReferralRow>(
      `
      INSERT INTO referrals (
        referral_code, incident_id, hospital_id, clinical_requirement_id,
        verification_id, route_estimate_id, status, initiated_by,
        eta_minutes_at_creation, expires_at, sent_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        CASE WHEN $7 = 'SENT' THEN NOW() ELSE NULL END
      )
      RETURNING
        *, destination_selected_at::text, expires_at::text,
        sent_at::text, responded_at::text, created_at::text, updated_at::text
      `,
      [
        makeCode('REF'),
        data.incidentId,
        data.hospitalId,
        data.clinicalRequirementId ?? null,
        data.verificationId ?? null,
        data.routeEstimateId ?? null,
        data.status,
        data.initiatedBy,
        data.etaMinutesAtCreation ?? null,
        data.expiresAt ? data.expiresAt.toISOString() : null,
      ],
    );
    return mapReferral(res.rows[0]!);
  }

  async insertEvent(
    event: {
      referralId: string;
      fromStatus: ReferralStatus | null;
      toStatus: ReferralStatus;
      actorUserId: string;
      actorType: ReferralActorType;
      notes?: string | null;
      metadata?: Record<string, unknown>;
      isSimulated?: boolean;
    },
    client: DbExecutor,
  ): Promise<ReferralEventRecord> {
    const res = await client.query<{
      id: string;
      referral_id: string;
      from_status: ReferralStatus | null;
      to_status: ReferralStatus;
      actor_user_id: string;
      actor_type: ReferralActorType;
      notes: string | null;
      metadata: Record<string, unknown>;
      is_simulated: boolean;
      occurred_at: string;
    }>(
      `
      INSERT INTO referral_events (
        referral_id, from_status, to_status, actor_user_id, actor_type,
        notes, metadata, is_simulated
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
      RETURNING *, occurred_at::text
      `,
      [
        event.referralId,
        event.fromStatus,
        event.toStatus,
        event.actorUserId,
        event.actorType,
        event.notes ?? null,
        JSON.stringify(event.metadata ?? {}),
        Boolean(event.isSimulated),
      ],
    );
    const r = res.rows[0]!;
    return {
      id: r.id,
      referralId: r.referral_id,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      actorUserId: r.actor_user_id,
      actorType: r.actor_type,
      notes: r.notes,
      metadata: r.metadata,
      isSimulated: r.is_simulated,
      occurredAt: r.occurred_at,
    };
  }

  async findById(id: string, client?: DbExecutor): Promise<ReferralRecord | null> {
    const db = client ?? this.pool;
    const res = await db.query<RawReferralRow>(`${REFERRAL_SELECT} WHERE id = $1`, [id]);
    return res.rows[0] ? mapReferral(res.rows[0]) : null;
  }

  async findByIdForUpdate(id: string, client: DbExecutor): Promise<ReferralRecord | null> {
    const res = await client.query<RawReferralRow>(`${REFERRAL_SELECT} WHERE id = $1 FOR UPDATE`, [id]);
    return res.rows[0] ? mapReferral(res.rows[0]) : null;
  }

  async getEvents(referralId: string, client?: DbExecutor): Promise<ReferralEventRecord[]> {
    const db = client ?? this.pool;
    const res = await db.query<{
      id: string;
      referral_id: string;
      from_status: ReferralStatus | null;
      to_status: ReferralStatus;
      actor_user_id: string;
      actor_type: ReferralActorType;
      notes: string | null;
      metadata: Record<string, unknown>;
      is_simulated: boolean;
      occurred_at: string;
    }>(
      `
      SELECT *, occurred_at::text
      FROM referral_events
      WHERE referral_id = $1
      ORDER BY occurred_at ASC
      `,
      [referralId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      referralId: r.referral_id,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      actorUserId: r.actor_user_id,
      actorType: r.actor_type,
      notes: r.notes,
      metadata: r.metadata,
      isSimulated: r.is_simulated,
      occurredAt: r.occurred_at,
    }));
  }

  async listReferrals(filters: {
    incidentId?: string;
    hospitalId?: string;
    status?: ReferralStatus;
  }): Promise<ReferralRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.incidentId) {
      params.push(filters.incidentId);
      conditions.push(`incident_id = $${params.length}`);
    }
    if (filters.hospitalId) {
      params.push(filters.hospitalId);
      conditions.push(`hospital_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.pool.query<RawReferralRow>(
      `${REFERRAL_SELECT} ${where} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map(mapReferral);
  }

  async findAcceptedForIncidentHospital(
    incidentId: string,
    hospitalId: string,
    client: DbExecutor,
  ): Promise<ReferralRecord | null> {
    const res = await client.query<RawReferralRow>(
      `
      ${REFERRAL_SELECT}
      WHERE incident_id = $1
        AND hospital_id = $2
        AND status IN ('ACCEPTED', 'CONDITIONALLY_ACCEPTED')
      ORDER BY responded_at DESC NULLS LAST, created_at DESC
      LIMIT 1
      `,
      [incidentId, hospitalId],
    );
    return res.rows[0] ? mapReferral(res.rows[0]) : null;
  }

  async listOtherOpenReferrals(
    incidentId: string,
    excludeReferralId: string | null,
    client: DbExecutor,
  ): Promise<ReferralRecord[]> {
    const params: unknown[] = [incidentId];
    const excludeClause = excludeReferralId
      ? (() => {
          params.push(excludeReferralId);
          return `AND id <> $${params.length}`;
        })()
      : '';
    const res = await client.query<RawReferralRow>(
      `
      ${REFERRAL_SELECT}
      WHERE incident_id = $1
        ${excludeClause}
        AND status IN ('DRAFT', 'SENT', 'VIEWED', 'ACCEPTED', 'CONDITIONALLY_ACCEPTED')
      FOR UPDATE
      `,
      params,
    );
    return res.rows.map(mapReferral);
  }

  async updateReferralStatus(
    id: string,
    updates: {
      status: ReferralStatus;
      hospitalResponseNotes?: string | null;
      rejectionReason?: string | null;
      cancellationReason?: string | null;
      isSimulatedHospitalResponse?: boolean;
      destinationSelectedBy?: string | null;
      markSent?: boolean;
      markResponded?: boolean;
    },
    client: DbExecutor,
  ): Promise<ReferralRecord> {
    const res = await client.query<RawReferralRow>(
      `
      UPDATE referrals
      SET
        status = $2,
        hospital_response_notes = COALESCE($3, hospital_response_notes),
        rejection_reason = COALESCE($4, rejection_reason),
        cancellation_reason = COALESCE($5, cancellation_reason),
        is_simulated_hospital_response = COALESCE($6, is_simulated_hospital_response),
        destination_selected_by = COALESCE($7, destination_selected_by),
        destination_selected_at = CASE WHEN $2 = 'SELECTED_AS_DESTINATION' THEN NOW() ELSE destination_selected_at END,
        sent_at = CASE WHEN $8 THEN COALESCE(sent_at, NOW()) ELSE sent_at END,
        responded_at = CASE WHEN $9 THEN NOW() ELSE responded_at END
      WHERE id = $1
      RETURNING
        *, destination_selected_at::text, expires_at::text,
        sent_at::text, responded_at::text, created_at::text, updated_at::text
      `,
      [
        id,
        updates.status,
        updates.hospitalResponseNotes ?? null,
        updates.rejectionReason ?? null,
        updates.cancellationReason ?? null,
        updates.isSimulatedHospitalResponse ?? null,
        updates.destinationSelectedBy ?? null,
        Boolean(updates.markSent),
        Boolean(updates.markResponded),
      ],
    );
    return mapReferral(res.rows[0]!);
  }

  async insertTransfer(
    data: {
      incidentId: string;
      referralId: string;
      ambulanceId?: string | null;
      fromHospitalId?: string | null;
      toHospitalId: string;
      transferType: TransferType;
      initiatedBy: string;
      handoverNotes?: string | null;
      isSimulated: boolean;
    },
    client: DbExecutor,
  ): Promise<TransferRecord> {
    const res = await client.query<RawTransferRow>(
      `
      INSERT INTO transfer_records (
        transfer_code, incident_id, referral_id, ambulance_id, from_hospital_id,
        to_hospital_id, transfer_type, status, initiated_by, handover_notes, is_simulated
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'PLANNED', $8, $9, $10)
      RETURNING
        *, departed_at::text, arrived_at::text, handover_completed_at::text,
        created_at::text, updated_at::text
      `,
      [
        makeCode('TRF'),
        data.incidentId,
        data.referralId,
        data.ambulanceId ?? null,
        data.fromHospitalId ?? null,
        data.toHospitalId,
        data.transferType,
        data.initiatedBy,
        data.handoverNotes ?? null,
        data.isSimulated,
      ],
    );
    return mapTransfer(res.rows[0]!);
  }

  async findTransferByIdForUpdate(id: string, client: DbExecutor): Promise<TransferRecord | null> {
    const res = await client.query<RawTransferRow>(`${TRANSFER_SELECT} WHERE id = $1 FOR UPDATE`, [id]);
    return res.rows[0] ? mapTransfer(res.rows[0]) : null;
  }

  async listTransfers(filters: { incidentId?: string; toHospitalId?: string }): Promise<TransferRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.incidentId) {
      params.push(filters.incidentId);
      conditions.push(`incident_id = $${params.length}`);
    }
    if (filters.toHospitalId) {
      params.push(filters.toHospitalId);
      conditions.push(`to_hospital_id = $${params.length}`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await this.pool.query<RawTransferRow>(
      `${TRANSFER_SELECT} ${where} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map(mapTransfer);
  }

  async updateTransferStatus(
    id: string,
    updates: {
      status: TransferStatus;
      reason?: string | null;
      handoverNotes?: string | null;
      handoverAcknowledgedBy?: string | null;
    },
    client: DbExecutor,
  ): Promise<TransferRecord> {
    const res = await client.query<RawTransferRow>(
      `
      UPDATE transfer_records
      SET
        status = $2,
        aborted_reason = CASE WHEN $2 IN ('ABORTED', 'DIVERTED') THEN $3 ELSE aborted_reason END,
        handover_notes = COALESCE($4, handover_notes),
        handover_acknowledged_by = CASE WHEN $2 = 'COMPLETED' THEN $5 ELSE handover_acknowledged_by END,
        departed_at = CASE WHEN $2 = 'IN_TRANSIT' THEN COALESCE(departed_at, NOW()) ELSE departed_at END,
        arrived_at = CASE WHEN $2 = 'ARRIVED' THEN COALESCE(arrived_at, NOW()) ELSE arrived_at END,
        handover_completed_at = CASE WHEN $2 = 'COMPLETED' THEN NOW() ELSE handover_completed_at END
      WHERE id = $1
      RETURNING
        *, departed_at::text, arrived_at::text, handover_completed_at::text,
        created_at::text, updated_at::text
      `,
      [
        id,
        updates.status,
        updates.reason ?? null,
        updates.handoverNotes ?? null,
        updates.handoverAcknowledgedBy ?? null,
      ],
    );
    return mapTransfer(res.rows[0]!);
  }
}
