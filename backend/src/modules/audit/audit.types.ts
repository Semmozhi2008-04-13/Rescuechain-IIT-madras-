export type AuditOutcome = 'SUCCESS' | 'DENIED' | 'FAILURE';

export interface AuditLogInput {
  requestId?: string | null;
  actorUserId?: string | null;
  actorRoles?: string[];
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome: AuditOutcome;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditLogRecord {
  id: string;
  request_id: string | null;
  actor_user_id: string | null;
  actor_roles: string[];
  action: string;
  entity_type: string;
  entity_id: string | null;
  outcome: AuditOutcome;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface AuditLogQuery {
  page: number;
  limit: number;
  action?: string;
  entityType?: string;
  actorUserId?: string;
  outcome?: AuditOutcome;
}
