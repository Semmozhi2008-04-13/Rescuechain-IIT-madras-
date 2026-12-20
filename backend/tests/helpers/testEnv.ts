import type { AppEnv } from '../../src/config/env';

export function makeTestEnv(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    PORT: '4000',
    LOG_LEVEL: 'silent',
    TRUST_PROXY: 'false',
    DATABASE_URL: 'postgresql://testuser:testpass@localhost:5432/rescuechain_test',
    DB_POOL_MIN: '0',
    DB_POOL_MAX: '5',
    DB_IDLE_TIMEOUT_MS: '30000',
    DB_CONNECTION_TIMEOUT_MS: '5000',
    DB_SSL: 'false',
    CORS_ALLOWED_ORIGINS: 'http://localhost:3000',
    RATE_LIMIT_WINDOW_MS: '60000',
    RATE_LIMIT_MAX_REQUESTS: '100',
    REQUEST_BODY_LIMIT: '100kb',
    OSRM_BASE_URL: 'http://localhost:5000',
    OSRM_TIMEOUT_MS: '5000',
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-characters-long',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-different-32-chars-long',
    ...overrides,
  };
}

export function makeParsedTestEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  return {
    NODE_ENV: 'test',
    PORT: 4000,
    LOG_LEVEL: 'silent',
    TRUST_PROXY: false,
    DATABASE_URL: 'postgresql://testuser:testpass@localhost:5432/rescuechain_test',
    DB_POOL_MIN: 0,
    DB_POOL_MAX: 5,
    DB_IDLE_TIMEOUT_MS: 30000,
    DB_CONNECTION_TIMEOUT_MS: 5000,
    DB_SSL: false,
    CORS_ALLOWED_ORIGINS: ['http://localhost:3000'],
    RATE_LIMIT_WINDOW_MS: 60000,
    RATE_LIMIT_MAX_REQUESTS: 100,
    REQUEST_BODY_LIMIT: '100kb',
    OSRM_BASE_URL: 'http://localhost:5000',
    OSRM_TIMEOUT_MS: 5000,
    JWT_ACCESS_SECRET: 'test-access-secret-value-at-least-32-characters-long',
    JWT_REFRESH_SECRET: 'test-refresh-secret-value-different-32-chars-long',
    ...overrides,
  };
}
