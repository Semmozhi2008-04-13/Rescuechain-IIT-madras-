import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError } from '../errors/AppError';
import type { ApiErrorResponse } from '../types/api';

interface PgLikeError {
  code?: string;
}

function isPgError(error: unknown): error is PgLikeError {
  return typeof error === 'object' && error !== null && typeof (error as PgLikeError).code === 'string';
}

function isMalformedJsonError(error: unknown): boolean {
  if (!(error instanceof SyntaxError)) {
    return false;
  }
  const withStatus = error as SyntaxError & { status?: number; type?: string };
  return withStatus.status === 400 && withStatus.type === 'entity.parse.failed';
}

function isPayloadTooLargeError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const withType = error as { status?: number; type?: string };
  return withType.status === 413 || withType.type === 'entity.too.large';
}

function mapErrorToAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof ZodError) {
    return AppError.validation(
      error.issues.map((issue) => ({
        field: issue.path.join('.') || undefined,
        message: issue.message,
      })),
    );
  }

  if (isMalformedJsonError(error)) {
    return AppError.badRequest('Malformed JSON request body', 'INVALID_JSON');
  }

  if (isPayloadTooLargeError(error)) {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds allowed size limit');
  }

  if (isPgError(error)) {
    switch (error.code) {
      case '23505':
        return AppError.conflict('A record with this unique value already exists', 'UNIQUE_VIOLATION');
      case '23503':
        return AppError.conflict('Referenced record does not exist or is in use', 'FOREIGN_KEY_VIOLATION');
      case '23514':
        return AppError.badRequest('Data violates a domain constraint', 'CHECK_VIOLATION');
      case '22P02':
        return AppError.badRequest('Invalid input identifier or format', 'INVALID_FORMAT');
      default:
        break;
    }
  }

  return AppError.internal('An unexpected internal error occurred', error);
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const appError = mapErrorToAppError(err);

    if (appError.statusCode >= 500) {
      logger.error(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          statusCode: appError.statusCode,
          errorCode: appError.code,
          err:
            err instanceof Error
              ? { name: err.name, message: err.message, stack: err.stack }
              : { message: 'Non-Error thrown' },
        },
        'Unhandled server error',
      );
    } else {
      logger.warn(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          statusCode: appError.statusCode,
          errorCode: appError.code,
        },
        'Handled client error',
      );
    }

    const payload: ApiErrorResponse = {
      success: false,
      data: null,
      error: {
        code: appError.code,
        message:
          appError.statusCode >= 500 && !appError.isOperational
            ? 'An unexpected internal error occurred'
            : appError.message,
        ...(appError.details && appError.details.length > 0 ? { details: appError.details } : {}),
      },
      requestId: req.requestId,
    };

    res.status(appError.statusCode).json(payload);
  };
}
