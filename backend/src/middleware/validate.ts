import type { RequestHandler } from 'express';
import type { ZodError, ZodTypeAny } from 'zod';
import { AppError } from '../errors/AppError';
import type { ApiErrorDetail } from '../types/api';

export interface RequestValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

function formatZodIssues(error: ZodError, location: string): ApiErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? `${location}.${issue.path.join('.')}` : location,
    message: issue.message,
  }));
}

export function validateRequest(schemas: RequestValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    const details: ApiErrorDetail[] = [];

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error, 'params'));
      } else {
        req.params = parsed.data;
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error, 'query'));
      } else {
        req.query = parsed.data;
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        details.push(...formatZodIssues(parsed.error, 'body'));
      } else {
        req.body = parsed.data;
      }
    }

    if (details.length > 0) {
      next(AppError.validation(details));
      return;
    }

    next();
  };
}
