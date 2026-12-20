import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response';
import type { AuditService } from './audit.service';
import type { AuditLogQuery } from './audit.types';

export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  list = async (req: Request, res: Response): Promise<void> => {
    const query = req.query as unknown as AuditLogQuery;
    const { rows, total } = await this.auditService.list(query);
    sendSuccess(req, res, rows, 200, {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    });
  };
}
