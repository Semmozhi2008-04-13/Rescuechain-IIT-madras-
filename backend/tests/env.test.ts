import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from '../src/config/env';
import { makeTestEnv } from './helpers/testEnv';

describe('Environment validation (parseEnv)', () => {
  it('parses a valid environment configuration', () => {
    const env = parseEnv(makeTestEnv({
      CORS_ALLOWED_ORIGINS: 'http://localhost:3000, https://app.rescuechain.example',
    }));

    expect(env.NODE_ENV).toBe('test');
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ALLOWED_ORIGINS).toEqual([
      'http://localhost:3000',
      'https://app.rescuechain.example',
    ]);
    expect(env.DB_SSL).toBe(false);
    expect(env.TRUST_PROXY).toBe(false);
  });

  it('rejects missing DATABASE_URL', () => {
    const raw = makeTestEnv();
    delete raw.DATABASE_URL;

    expect(() => parseEnv(raw)).toThrow(EnvValidationError);
  });

  it('rejects non-PostgreSQL DATABASE_URL scheme', () => {
    const raw = makeTestEnv({ DATABASE_URL: 'mongodb://localhost:27017/rescuechain' });

    try {
      parseEnv(raw);
      expect.unreachable('Expected parseEnv to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as EnvValidationError).issues.some((i) => i.includes('DATABASE_URL'))).toBe(true);
    }
  });

  it('rejects out-of-range PORT values', () => {
    expect(() => parseEnv(makeTestEnv({ PORT: '70000' }))).toThrow(EnvValidationError);
    expect(() => parseEnv(makeTestEnv({ PORT: '0' }))).toThrow(EnvValidationError);
    expect(() => parseEnv(makeTestEnv({ PORT: 'not-a-number' }))).toThrow(EnvValidationError);
  });

  it('rejects wildcard CORS_ALLOWED_ORIGINS', () => {
    expect(() => parseEnv(makeTestEnv({ CORS_ALLOWED_ORIGINS: '*' }))).toThrow(EnvValidationError);
  });

  it('rejects invalid CORS_ALLOWED_ORIGINS URL', () => {
    expect(() => parseEnv(makeTestEnv({ CORS_ALLOWED_ORIGINS: 'ftp://bad.example' }))).toThrow(
      EnvValidationError,
    );
  });

  it('rejects short or identical JWT secrets', () => {
    expect(() => parseEnv(makeTestEnv({ JWT_ACCESS_SECRET: 'too-short' }))).toThrow(
      EnvValidationError,
    );

    const same = 'same-secret-value-at-least-32-characters-long-12345';
    expect(() =>
      parseEnv(makeTestEnv({ JWT_ACCESS_SECRET: same, JWT_REFRESH_SECRET: same })),
    ).toThrow(EnvValidationError);
  });

  it('rejects DB_POOL_MIN greater than DB_POOL_MAX', () => {
    expect(() => parseEnv(makeTestEnv({ DB_POOL_MIN: '12', DB_POOL_MAX: '5' }))).toThrow(
      EnvValidationError,
    );
  });
});
