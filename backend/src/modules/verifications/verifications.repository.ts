import type { Pool, PoolClient } from 'pg';
import {
  DEFAULT_READINESS_TTL_MINUTES,
  computeVerificationFreshness,
  type ChecklistItemCode,
  type ChecklistResult,
  type HospitalReadinessVerificationRecord,
  type RecordVerificationInput,
  type VerificationChecklistItemRecord,
  type VerificationResponseStatus,
  type VerificationSourceType,
} from './verifications.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface RawVerificationRow {
  id: string;
  incident_id: string;
  hospital_id: string;
  verified_by: string;
  contact_id: string | null;
  contact_person_name: string | null;
  contact_phone_used: string | null;
  source_type: VerificationSourceType;
  is_simulated: boolean;
  response_status: VerificationResponseStatus;
  estimated_acceptance_window_min: number | null;
  contact_notes: string;
  verified_at: string;
  created_at: string;
}

export class VerificationsRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  private async loadChecklists(
    verificationIds: string[],
    client?: DbExecutor,
  ): Promise<Map<string, VerificationChecklistItemRecord[]>> {
    const map = new Map<string, VerificationChecklistItemRecord[]>();
    if (verificationIds.length === 0) return map;

    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      verification_id: string;
      item_code: ChecklistItemCode;
      capability_id: string | null;
      result: ChecklistResult;
      detail_notes: string | null;
    }>(
      `
      SELECT id, verification_id, item_code, capability_id, result, detail_notes
      FROM hospital_verification_checklist_items
      WHERE verification_id = ANY($1::uuid[])
      ORDER BY id ASC
      `,
      [verificationIds],
    );

    for (const r of result.rows) {
      const items = map.get(r.verification_id) ?? [];
      items.push({
        id: r.id,
        itemCode: r.item_code,
        capabilityId: r.capability_id,
        result: r.result,
        detailNotes: r.detail_notes,
      });
      map.set(r.verification_id, items);
    }

    return map;
  }

  private mapRow(
    row: RawVerificationRow,
    checklist: VerificationChecklistItemRecord[],
    ttlMinutes: number,
  ): HospitalReadinessVerificationRecord {
    return {
      id: row.id,
      incidentId: row.incident_id,
      hospitalId: row.hospital_id,
      verifiedBy: row.verified_by,
      contactId: row.contact_id,
      contactPersonName: row.contact_person_name,
      contactPhoneUsed: row.contact_phone_used,
      sourceType: row.source_type,
      isSimulated: row.is_simulated,
      responseStatus: row.response_status,
      estimatedAcceptanceWindowMin: row.estimated_acceptance_window_min,
      contactNotes: row.contact_notes,
      verifiedAt: row.verified_at,
      freshness: computeVerificationFreshness(row.verified_at, ttlMinutes),
      checklist,
      createdAt: row.created_at,
    };
  }

  async insertAppendOnly(
    incidentId: string,
    verifiedBy: string,
    input: RecordVerificationInput,
    isSimulated: boolean,
    client: DbExecutor,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<HospitalReadinessVerificationRecord> {
    const inserted = await client.query<RawVerificationRow>(
      `
      INSERT INTO hospital_readiness_verifications (
        incident_id, hospital_id, verified_by, contact_id, contact_person_name,
        contact_phone_used, source_type, is_simulated, response_status,
        estimated_acceptance_window_min, contact_notes, verified_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12::timestamptz, NOW()))
      RETURNING *, verified_at::text, created_at::text
      `,
      [
        incidentId,
        input.hospitalId,
        verifiedBy,
        input.contactId ?? null,
        input.contactPersonName ?? null,
        input.contactPhoneUsed ?? null,
        input.sourceType,
        isSimulated,
        input.responseStatus,
        input.estimatedAcceptanceWindowMin ?? null,
        input.contactNotes,
        input.verifiedAt ?? null,
      ],
    );
    const row = inserted.rows[0]!;

    const checklistRecords: VerificationChecklistItemRecord[] = [];
    for (const item of input.checklist) {
      const ci = await client.query<{
        id: string;
        item_code: ChecklistItemCode;
        capability_id: string | null;
        result: ChecklistResult;
        detail_notes: string | null;
      }>(
        `
        INSERT INTO hospital_verification_checklist_items (
          verification_id, item_code, capability_id, result, detail_notes
        )
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, item_code, capability_id, result, detail_notes
        `,
        [row.id, item.itemCode, item.capabilityId ?? null, item.result, item.detailNotes ?? null],
      );
      const c = ci.rows[0]!;
      checklistRecords.push({
        id: c.id,
        itemCode: c.item_code,
        capabilityId: c.capability_id,
        result: c.result,
        detailNotes: c.detail_notes,
      });
    }

    return this.mapRow(row, checklistRecords, ttlMinutes);
  }

  async listByIncident(
    incidentId: string,
    hospitalId?: string,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<HospitalReadinessVerificationRecord[]> {
    const params: unknown[] = [incidentId];
    const hospitalFilter = hospitalId
      ? (() => {
          params.push(hospitalId);
          return `AND hospital_id = $${params.length}`;
        })()
      : '';

    const result = await this.pool.query<RawVerificationRow>(
      `
      SELECT *, verified_at::text, created_at::text
      FROM hospital_readiness_verifications
      WHERE incident_id = $1 ${hospitalFilter}
      ORDER BY verified_at DESC, created_at DESC
      `,
      params,
    );

    const checklists = await this.loadChecklists(result.rows.map((r) => r.id));
    return result.rows.map((r) => this.mapRow(r, checklists.get(r.id) ?? [], ttlMinutes));
  }

  async getLatestByHospitalForIncident(
    incidentId: string,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
    client?: DbExecutor,
  ): Promise<Map<string, HospitalReadinessVerificationRecord>> {
    const db = client ?? this.pool;
    const result = await db.query<RawVerificationRow>(
      `
      SELECT DISTINCT ON (hospital_id)
        *, verified_at::text, created_at::text
      FROM hospital_readiness_verifications
      WHERE incident_id = $1
      ORDER BY hospital_id, verified_at DESC, created_at DESC
      `,
      [incidentId],
    );

    const checklists = await this.loadChecklists(result.rows.map((r) => r.id), db);
    const map = new Map<string, HospitalReadinessVerificationRecord>();
    for (const row of result.rows) {
      map.set(row.hospital_id, this.mapRow(row, checklists.get(row.id) ?? [], ttlMinutes));
    }
    return map;
  }

  async findById(
    id: string,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
    client?: DbExecutor,
  ): Promise<HospitalReadinessVerificationRecord | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawVerificationRow>(
      `
      SELECT *, verified_at::text, created_at::text
      FROM hospital_readiness_verifications
      WHERE id = $1
      `,
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    const checklists = await this.loadChecklists([row.id], db);
    return this.mapRow(row, checklists.get(row.id) ?? [], ttlMinutes);
  }
}
