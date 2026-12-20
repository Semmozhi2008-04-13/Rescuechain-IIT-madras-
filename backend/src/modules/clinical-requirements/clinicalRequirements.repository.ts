import type { Pool, PoolClient } from 'pg';
import type {
  CapabilityPriority,
  ClinicalRequirementRecord,
  ConsciousnessLevel,
  RequiredCapabilityItem,
  SubmitClinicalRequirementsInput,
} from './clinicalRequirements.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export class ClinicalRequirementsRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  private async loadCapabilitiesForIds(
    requirementIds: string[],
    client?: DbExecutor,
  ): Promise<Map<string, RequiredCapabilityItem[]>> {
    const map = new Map<string, RequiredCapabilityItem[]>();
    if (requirementIds.length === 0) return map;

    const db = client ?? this.pool;
    const result = await db.query<{
      clinical_requirement_id: string;
      capability_id: string;
      capability_code: string;
      capability_name: string;
      priority: CapabilityPriority;
      notes: string | null;
    }>(
      `
      SELECT
        irc.clinical_requirement_id,
        irc.capability_id,
        UPPER(cc.code) AS capability_code,
        cc.name AS capability_name,
        irc.priority,
        irc.notes
      FROM incident_required_capabilities irc
      JOIN clinical_capabilities cc ON cc.id = irc.capability_id
      WHERE irc.clinical_requirement_id = ANY($1::uuid[])
      ORDER BY irc.priority ASC, cc.code ASC
      `,
      [requirementIds],
    );

    for (const r of result.rows) {
      const list = map.get(r.clinical_requirement_id) ?? [];
      list.push({
        capabilityId: r.capability_id,
        capabilityCode: r.capability_code,
        capabilityName: r.capability_name,
        priority: r.priority,
        notes: r.notes,
      });
      map.set(r.clinical_requirement_id, list);
    }

    return map;
  }

  async findCurrent(incidentId: string, client?: DbExecutor): Promise<ClinicalRequirementRecord | null> {
    const db = client ?? this.pool;
    const res = await db.query<{
      id: string;
      incident_id: string;
      version_number: number;
      is_current: boolean;
      authored_by: string;
      author_role_code: string;
      consciousness_level: ConsciousnessLevel;
      airway_concern: boolean;
      oxygen_required: boolean;
      ventilator_likely_needed: boolean;
      stabilization_notes: string | null;
      clinical_summary: string | null;
      supersedes_id: string | null;
      created_at: string;
    }>(
      `
      SELECT *, created_at::text
      FROM incident_clinical_requirements
      WHERE incident_id = $1 AND is_current = TRUE
      LIMIT 1
      `,
      [incidentId],
    );
    const row = res.rows[0];
    if (!row) return null;

    const capsMap = await this.loadCapabilitiesForIds([row.id], db);
    return {
      id: row.id,
      incidentId: row.incident_id,
      versionNumber: row.version_number,
      isCurrent: row.is_current,
      authoredBy: row.authored_by,
      authorRoleCode: row.author_role_code,
      consciousnessLevel: row.consciousness_level,
      airwayConcern: row.airway_concern,
      oxygenRequired: row.oxygen_required,
      ventilatorLikelyNeeded: row.ventilator_likely_needed,
      stabilizationNotes: row.stabilization_notes,
      clinicalSummary: row.clinical_summary,
      supersedesId: row.supersedes_id,
      requiredCapabilities: capsMap.get(row.id) ?? [],
      createdAt: row.created_at,
    };
  }

  async listHistory(incidentId: string): Promise<ClinicalRequirementRecord[]> {
    const res = await this.pool.query<{
      id: string;
      incident_id: string;
      version_number: number;
      is_current: boolean;
      authored_by: string;
      author_role_code: string;
      consciousness_level: ConsciousnessLevel;
      airway_concern: boolean;
      oxygen_required: boolean;
      ventilator_likely_needed: boolean;
      stabilization_notes: string | null;
      clinical_summary: string | null;
      supersedes_id: string | null;
      created_at: string;
    }>(
      `
      SELECT *, created_at::text
      FROM incident_clinical_requirements
      WHERE incident_id = $1
      ORDER BY version_number DESC
      `,
      [incidentId],
    );
    const ids = res.rows.map((r) => r.id);
    const capsMap = await this.loadCapabilitiesForIds(ids);

    return res.rows.map((row) => ({
      id: row.id,
      incidentId: row.incident_id,
      versionNumber: row.version_number,
      isCurrent: row.is_current,
      authoredBy: row.authored_by,
      authorRoleCode: row.author_role_code,
      consciousnessLevel: row.consciousness_level,
      airwayConcern: row.airway_concern,
      oxygenRequired: row.oxygen_required,
      ventilatorLikelyNeeded: row.ventilator_likely_needed,
      stabilizationNotes: row.stabilization_notes,
      clinicalSummary: row.clinical_summary,
      supersedesId: row.supersedes_id,
      requiredCapabilities: capsMap.get(row.id) ?? [],
      createdAt: row.created_at,
    }));
  }

  async insertNewVersion(
    incidentId: string,
    authoredBy: string,
    input: SubmitClinicalRequirementsInput,
    client: DbExecutor,
  ): Promise<ClinicalRequirementRecord> {
    const current = await this.findCurrent(incidentId, client);
    if (current) {
      await client.query(
        `UPDATE incident_clinical_requirements SET is_current = FALSE WHERE id = $1`,
        [current.id],
      );
    }

    const versionNumber = current ? current.versionNumber + 1 : 1;
    const inserted = await client.query<{ id: string }>(
      `
      INSERT INTO incident_clinical_requirements (
        incident_id, version_number, is_current, authored_by, author_role_code,
        consciousness_level, airway_concern, oxygen_required, ventilator_likely_needed,
        stabilization_notes, clinical_summary, supersedes_id
      )
      VALUES ($1, $2, TRUE, $3, 'MEDICAL_STAFF', $4, $5, $6, $7, $8, $9, $10)
      RETURNING id
      `,
      [
        incidentId,
        versionNumber,
        authoredBy,
        input.consciousnessLevel,
        input.airwayConcern,
        input.oxygenRequired,
        input.ventilatorLikelyNeeded,
        input.stabilizationNotes ?? null,
        input.clinicalSummary ?? null,
        current?.id ?? null,
      ],
    );
    const reqId = inserted.rows[0]!.id;

    for (const cap of input.requiredCapabilities) {
      await client.query(
        `
        INSERT INTO incident_required_capabilities (
          clinical_requirement_id, capability_id, priority, notes
        )
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (clinical_requirement_id, capability_id) DO UPDATE SET
          priority = EXCLUDED.priority,
          notes = EXCLUDED.notes
        `,
        [reqId, cap.capabilityId, cap.priority, cap.notes ?? null],
      );
    }

    const created = await this.findCurrent(incidentId, client);
    if (!created) throw new Error('Failed to load newly inserted clinical requirement');
    return created;
  }
}
