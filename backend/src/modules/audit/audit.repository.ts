import type { Pool, PoolClient } from 'pg';
import type { AuditLogInput, AuditLogQuery, AuditLogRecord } from './audit.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export class AuditRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async insert(
    entry: AuditLogInput,
    client?: DbExecutor,
  ): Promise<AuditLogRecord> {
    const db = client ?? this.pool;
    const result = await db.query<AuditLogRecord>(
      `
      INSERT INTO audit_logs (
        request_id, actor_user_id, actor_roles, action, entity_type,
        entity_id, outcome, metadata, ip_address, user_agent
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
      RETURNING *
      `,
      [
        entry.requestId ?? null,
        entry.actorUserId ?? null,
        entry.actorRoles ?? [],
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        entry.outcome,
        JSON.stringify(entry.metadata ?? {}),
        entry.ipAddress ?? null,
        entry.userAgent ?? null,
      ],
    );

    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to insert audit log entry');
    }
    return row;
  }

  async list(query: AuditLogQuery): Promise<{ rows: AuditLogRecord[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.action) {
      params.push(query.action);
      conditions.push(`action = $${params.length}`);
    }
    if (query.entityType) {
      params.push(query.entityType);
      conditions.push(`entity_type = $${params.length}`);
    }
    if (query.actorUserId) {
      params.push(query.actorUserId);
      conditions.push(`actor_user_id = $${params.length}`);
    }
    if (query.outcome) {
      params.push(query.outcome);
      conditions.push(`outcome = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countResult = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_logs ${whereClause}`,
      params,
    );
    const total = Number(countResult.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const listParams = [...params, query.limit, offset];
    const dataResult = await this.pool.query<AuditLogRecord>(
      `
      SELECT *
      FROM audit_logs
      ${whereClause}
      ORDER BY created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
      `,
      listParams,
    );

    return { rows: dataResult.rows, total };
  }
}
