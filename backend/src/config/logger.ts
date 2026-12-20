import pino, { type Logger, type LoggerOptions } from 'pino';
import type { AppEnv } from './env';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'currentPassword',
  'newPassword',
  'temporaryPassword',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'databaseUrl',
  'clinicalSummary',
  'stabilizationNotes',
  'callerSummary',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.temporaryPassword',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.databaseUrl',
  '*.clinicalSummary',
  '*.stabilizationNotes',
  '*.callerSummary',
];

export function createLogger(
  options: Pick<AppEnv, 'NODE_ENV' | 'LOG_LEVEL'>,
): Logger {
  const pinoOptions: LoggerOptions = {
    level: options.NODE_ENV === 'test' && options.LOG_LEVEL === 'info' ? 'silent' : options.LOG_LEVEL,
    base: {
      service: 'rescuechain-backend',
      env: options.NODE_ENV,
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (options.NODE_ENV === 'development') {
    pinoOptions.transport = {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    };
  }

  return pino(pinoOptions);
}
