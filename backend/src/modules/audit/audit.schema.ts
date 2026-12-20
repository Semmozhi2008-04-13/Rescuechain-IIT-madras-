import { z } from 'zod';

export const listAuditLogsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  action: z.string().min(1).max(100).optional(),
  entityType: z.string().min(1).max(100).optional(),
  actorUserId: z.string().uuid().optional(),
  outcome: z.enum(['SUCCESS', 'DENIED', 'FAILURE']).optional(),
});
