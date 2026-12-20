import type { CorsOptions } from 'cors';
import { AppError } from '../errors/AppError';

export function createCorsOptions(allowedOrigins: string[]): CorsOptions {
  const normalizedAllowlist = new Set(
    allowedOrigins.map((origin) => origin.replace(/\/+$/, '').toLowerCase()),
  );

  return {
    origin(requestOrigin, callback) {
      // Allow non-browser requests with no Origin header (e.g., curl, health probes, server-to-server)
      if (!requestOrigin) {
        callback(null, true);
        return;
      }

      const normalized = requestOrigin.replace(/\/+$/, '').toLowerCase();
      if (normalizedAllowlist.has(normalized)) {
        callback(null, true);
        return;
      }

      callback(AppError.forbidden('Origin not allowed by CORS policy', 'CORS_ORIGIN_DENIED'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  };
}
