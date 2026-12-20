import type { PoolClient } from 'pg';
import type { AuditRepository } from './audit.repository';
import type { AuditLogInput, AuditLogQuery, AuditLogRecord } from './audit.types';

const SENSITIVE_KEY_PATTERN =
  /^(password|currentpassword|newpassword|temporarypassword|passwordhash|token|accesstoken|refreshtoken|cookie|authorization|secret|databaseurl|clinicalsummary|stabilizationnotes|callersummary)$/i;

export function sanitizeAuditMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditMetadata(item));
  }
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        clean[key] = '[REDACTED]';
      } else {
        clean[key] = sanitizeAuditMetadata(entry);
      }
    }
    return clean;
  }
  return value;
}

export class AuditService {
  constructor(private readonly auditRepo: AuditRepository) {}

  async record(entry: AuditLogInput, client?: PoolClient): Promise<void> {
    const sanitizedMetadata = sanitizeAuditMetadata(entry.metadata ?? {}) as Record<string, unknown>;
    await this.auditRepo.insert(
      {
        ...entry,
        metadata: sanitizedMetadata,
      },
      client,
    );
  }

  async list(query: AuditLogQuery): Promise<{ rows: AuditLogRecord[]; total: number }> {
    return this.auditRepo.list(query);
  }
}
