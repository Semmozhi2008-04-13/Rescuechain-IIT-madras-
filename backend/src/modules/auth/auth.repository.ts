import type { Pool, PoolClient } from 'pg';
import type { RefreshTokenRecord } from './auth.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export class AuthRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async createRefreshToken(
    data: {
      userId: string;
      tokenHash: string;
      expiresAt: Date;
      userAgent?: string | null;
      ipAddress?: string | null;
    },
    client?: DbExecutor,
  ): Promise<string> {
    const db = client ?? this.pool;
    const result = await db.query<{ id: string }>(
      `
      INSERT INTO refresh_tokens (user_id, token_hash, expires_at, user_agent, ip_address)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
      `,
      [
        data.userId,
        data.tokenHash,
        data.expiresAt.toISOString(),
        data.userAgent ?? null,
        data.ipAddress ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to store refresh token');
    }
    return row.id;
  }

  async findRefreshTokenByHash(
    tokenHash: string,
    client?: DbExecutor,
  ): Promise<RefreshTokenRecord | null> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      user_id: string;
      token_hash: string;
      expires_at: string;
      revoked_at: string | null;
      replaced_by_id: string | null;
    }>(
      `
      SELECT id, user_id, token_hash, expires_at::text, revoked_at::text, replaced_by_id
      FROM refresh_tokens
      WHERE token_hash = $1
      `,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
      replacedById: row.replaced_by_id,
    };
  }

  async revokeRefreshToken(
    id: string,
    replacedById: string | null,
    client?: DbExecutor,
  ): Promise<void> {
    const db = client ?? this.pool;
    await db.query(
      `
      UPDATE refresh_tokens
      SET revoked_at = COALESCE(revoked_at, NOW()),
          replaced_by_id = COALESCE(replaced_by_id, $2)
      WHERE id = $1
      `,
      [id, replacedById],
    );
  }

  async revokeAllForUser(userId: string, client?: DbExecutor): Promise<void> {
    const db = client ?? this.pool;
    await db.query(
      `
      UPDATE refresh_tokens
      SET revoked_at = NOW()
      WHERE user_id = $1 AND revoked_at IS NULL
      `,
      [userId],
    );
  }
}
