import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { AuthService } from '../src/modules/auth/auth.service';
import type { AuthRepository } from '../src/modules/auth/auth.repository';
import { hashPassword, verifyPassword } from '../src/modules/auth/password';
import {
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from '../src/modules/auth/tokens';
import { sanitizeAuditMetadata, type AuditService } from '../src/modules/audit/audit.service';
import type { UsersRepository } from '../src/modules/users/users.repository';
import type { UserWithAuthRecord } from '../src/modules/users/users.types';

const TEST_SECRET = 'test-access-secret-value-at-least-32-characters-long';

function makeMockUser(overrides: Partial<UserWithAuthRecord> = {}): UserWithAuthRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'coord@demo.rescuechain.local',
    passwordHash: '',
    fullName: 'Demo Coordinator',
    phone: null,
    hospitalId: null,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    roles: ['EMERGENCY_COORDINATOR'],
    canAuthorClinicalRequirements: false,
    activeAmbulanceId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeMockPool(): Pool {
  const client = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
  return {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [] }),
  } as unknown as Pool;
}

describe('Password hashing (scrypt)', () => {
  it('hashes with unique random salts and verifies matching password', async () => {
    const hashA = await hashPassword('StrongPass!2026');
    const hashB = await hashPassword('StrongPass!2026');

    expect(hashA).toMatch(/^scrypt\$/);
    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword('StrongPass!2026', hashA)).toBe(true);
    expect(await verifyPassword('WrongPass!2026', hashA)).toBe(false);
    expect(await verifyPassword('StrongPass!2026', '$SIMULATED_DISABLED_HASH_DO_NOT_USE$')).toBe(false);
  });
});

describe('JWT access tokens & opaque refresh tokens', () => {
  it('signs and verifies valid access token', () => {
    const token = signAccessToken(
      {
        sub: '11111111-1111-4111-8111-111111111111',
        email: 'admin@demo.rescuechain.local',
        roles: ['ADMIN'],
        hospitalId: null,
        canAuthorClinicalRequirements: false,
      },
      TEST_SECRET,
      300,
    );

    const claims = verifyAccessToken(token, TEST_SECRET);
    expect(claims.sub).toBe('11111111-1111-4111-8111-111111111111');
    expect(claims.roles).toEqual(['ADMIN']);
    expect(claims.jti).toBeTruthy();
  });

  it('rejects expired access tokens with TOKEN_EXPIRED', async () => {
    const token = signAccessToken(
      {
        sub: '11111111-1111-4111-8111-111111111111',
        email: 'admin@demo.rescuechain.local',
        roles: ['ADMIN'],
        hospitalId: null,
        canAuthorClinicalRequirements: false,
      },
      TEST_SECRET,
      -5, // already expired
    );

    expect(() => verifyAccessToken(token, TEST_SECRET)).toThrowError(
      expect.objectContaining({ statusCode: 401, code: 'TOKEN_EXPIRED' }),
    );
  });

  it('rejects tokens signed with wrong secret', () => {
    const token = signAccessToken(
      {
        sub: '11111111-1111-4111-8111-111111111111',
        email: 'admin@demo.rescuechain.local',
        roles: ['ADMIN'],
        hospitalId: null,
        canAuthorClinicalRequirements: false,
      },
      TEST_SECRET,
      300,
    );

    expect(() =>
      verifyAccessToken(token, 'completely-different-secret-value-at-least-32-chars'),
    ).toThrowError(expect.objectContaining({ statusCode: 401, code: 'INVALID_TOKEN' }));
  });

  it('hashes refresh tokens deterministically without storing raw value', () => {
    const raw = generateRefreshToken();
    const hash = hashRefreshToken(raw);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toBe(raw);
  });
});

describe('AuthService lifecycle', () => {
  it('authenticates valid credentials and never exposes passwordHash', async () => {
    const user = makeMockUser({ passwordHash: await hashPassword('CorrectHorse!123') });
    const usersRepo = {
      findByEmail: vi.fn().mockResolvedValue(user),
      updateLastLogin: vi.fn().mockResolvedValue(undefined),
    } as unknown as UsersRepository;
    const authRepo = {
      createRefreshToken: vi.fn().mockResolvedValue('rt-id-1'),
    } as unknown as AuthRepository;
    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService;

    const service = new AuthService({
      pool: makeMockPool(),
      usersRepo,
      authRepo,
      auditService,
      jwtAccessSecret: TEST_SECRET,
    });

    const session = await service.login(
      { email: user.email, password: 'CorrectHorse!123' },
      { requestId: 'req-1' },
    );

    expect(session.user.email).toBe(user.email);
    expect('passwordHash' in session.user).toBe(false);
    expect(session.accessToken).toBeTruthy();
    expect(session.refreshToken).toBeTruthy();
    expect(authRepo.createRefreshToken).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGIN_SUCCESS', outcome: 'SUCCESS' }),
      expect.anything(),
    );
  });

  it('rejects invalid credentials with 401 INVALID_CREDENTIALS and logs audit', async () => {
    const user = makeMockUser({ passwordHash: await hashPassword('CorrectHorse!123') });
    const usersRepo = {
      findByEmail: vi.fn().mockResolvedValue(user),
    } as unknown as UsersRepository;
    const authRepo = {} as AuthRepository;
    const auditService = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new AuthService({
      pool: makeMockPool(),
      usersRepo,
      authRepo,
      auditService,
      jwtAccessSecret: TEST_SECRET,
    });

    await expect(
      service.login({ email: user.email, password: 'WrongPassword!123' }, {}),
    ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });

    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_LOGIN_FAILED', outcome: 'DENIED' }),
    );
  });

  it('blocks login for deactivated user with 403 ACCOUNT_INACTIVE', async () => {
    const user = makeMockUser({
      passwordHash: await hashPassword('CorrectHorse!123'),
      isActive: false,
    });
    const usersRepo = {
      findByEmail: vi.fn().mockResolvedValue(user),
    } as unknown as UsersRepository;
    const auditService = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new AuthService({
      pool: makeMockPool(),
      usersRepo,
      authRepo: {} as AuthRepository,
      auditService,
      jwtAccessSecret: TEST_SECRET,
    });

    await expect(
      service.login({ email: user.email, password: 'CorrectHorse!123' }, {}),
    ).rejects.toMatchObject({ statusCode: 403, code: 'ACCOUNT_INACTIVE' });
  });

  it('detects refresh token reuse and revokes ALL sessions for the user', async () => {
    const user = makeMockUser();
    const raw = generateRefreshToken();
    const authRepo = {
      findRefreshTokenByHash: vi.fn().mockResolvedValue({
        id: 'revoked-token-id',
        userId: user.id,
        tokenHash: hashRefreshToken(raw),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        revokedAt: new Date().toISOString(),
        replacedById: 'newer-token-id',
      }),
      revokeAllForUser: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuthRepository;
    const auditService = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new AuthService({
      pool: makeMockPool(),
      usersRepo: {} as UsersRepository,
      authRepo,
      auditService,
      jwtAccessSecret: TEST_SECRET,
    });

    await expect(service.refresh(raw, {})).rejects.toMatchObject({
      statusCode: 401,
      code: 'TOKEN_REUSE_DETECTED',
    });
    expect(authRepo.revokeAllForUser).toHaveBeenCalledWith(user.id);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTH_TOKEN_REFRESH_REUSE', outcome: 'DENIED' }),
    );
  });

  it('rejects expired refresh token with 401 TOKEN_EXPIRED', async () => {
    const raw = generateRefreshToken();
    const authRepo = {
      findRefreshTokenByHash: vi.fn().mockResolvedValue({
        id: 'expired-token-id',
        userId: '11111111-1111-4111-8111-111111111111',
        tokenHash: hashRefreshToken(raw),
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        revokedAt: null,
        replacedById: null,
      }),
      revokeRefreshToken: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuthRepository;

    const service = new AuthService({
      pool: makeMockPool(),
      usersRepo: {} as UsersRepository,
      authRepo,
      auditService: { record: vi.fn() } as unknown as AuditService,
      jwtAccessSecret: TEST_SECRET,
    });

    await expect(service.refresh(raw, {})).rejects.toMatchObject({
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
    });
    expect(authRepo.revokeRefreshToken).toHaveBeenCalledWith('expired-token-id', null);
  });

  it('sanitizes sensitive keys in audit metadata recursively', () => {
    const cleaned = sanitizeAuditMetadata({
      action: 'test',
      password: 'secret-password',
      nested: {
        refreshToken: 'rt-123',
        clinicalSummary: 'sensitive-patient-note',
        safeField: 'visible',
      },
    });

    expect(cleaned).toEqual({
      action: 'test',
      password: '[REDACTED]',
      nested: {
        refreshToken: '[REDACTED]',
        clinicalSummary: '[REDACTED]',
        safeField: 'visible',
      },
    });
  });
});
