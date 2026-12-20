import type { Request, Response } from 'express';
import type { ApiSuccessResponse, PaginationMeta } from '../types/api';

export function sendSuccess<T>(
  req: Request,
  res: Response,
  data: T,
  statusCode = 200,
  meta?: PaginationMeta,
): Response<ApiSuccessResponse<T>> {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    ...(meta !== undefined ? { meta } : {}),
    error: null,
    requestId: req.requestId,
  };

  return res.status(statusCode).json(payload);
}
