import type { ApiErrorDetail } from '../types/api';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    options?: {
      details?: ApiErrorDetail[];
      isOperational?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = options?.details;
    this.isOperational = options?.isOperational ?? true;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(message: string, code = 'BAD_REQUEST', details?: ApiErrorDetail[]): AppError {
    return new AppError(400, code, message, { details });
  }

  static validation(details: ApiErrorDetail[], message = 'Invalid request data'): AppError {
    return new AppError(400, 'VALIDATION_ERROR', message, { details });
  }

  static unauthorized(message = 'Authentication required', code = 'UNAUTHENTICATED'): AppError {
    return new AppError(401, code, message);
  }

  static forbidden(message = 'Access denied', code = 'FORBIDDEN'): AppError {
    return new AppError(403, code, message);
  }

  static notFound(message = 'Resource not found', code = 'NOT_FOUND'): AppError {
    return new AppError(404, code, message);
  }

  static conflict(message: string, code = 'CONFLICT'): AppError {
    return new AppError(409, code, message);
  }

  static unprocessable(message: string, code = 'UNPROCESSABLE_ENTITY'): AppError {
    return new AppError(422, code, message);
  }

  static tooManyRequests(message = 'Too many requests, please try again later'): AppError {
    return new AppError(429, 'RATE_LIMITED', message);
  }

  static internal(message = 'An unexpected internal error occurred', cause?: unknown): AppError {
    return new AppError(500, 'INTERNAL_ERROR', message, {
      isOperational: false,
      cause,
    });
  }
}
