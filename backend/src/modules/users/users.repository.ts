import type { Pool, PoolClient } from 'pg';
import type {
  ListUsersQuery,
  PublicUser,
  RoleCode,
  RoleRecord,
  UpdateUserInput,
  UserWithAuthRecord,
} from './users.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface RawUserRow {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  phone: string | null;
  hospital_id: string | null;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  roles: RoleCode[] | null;
  can_author_clinical_requirements: boolean;
  active_ambulance_id: string | null;
  created_at: string;
  updated_at: string;
}

const USER_SELECT_SQL = `
  SELECT
    u.id,
    u.email,
    u.password_hash,
    u.full_name,
    u.phone,
    u.hospital_id,
    u.is_active,
    u.must_change_password,
    u.last_login_at::text,
    COALESCE(
      ARRAY_AGG(DISTINCT r.code) FILTER (WHERE r.code IS NOT NULL),
      '{}'
    ) AS roles,
    COALESCE(BOOL_OR(r.can_author_clinical_requirements), FALSE) AS can_author_clinical_requirements,
    (
      SELECT aca.ambulance_id
      FROM ambulance_crew_assignments aca
      WHERE aca.user_id = u.id AND aca.is_active = TRUE
      LIMIT 1
    ) AS active_ambulance_id,
    u.created_at::text,
    u.updated_at::text
  FROM users u
  LEFT JOIN user_roles ur ON ur.user_id = u.id
  LEFT JOIN roles r ON r.id = ur.role_id
`;

function mapUserRow(row: RawUserRow): UserWithAuthRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    fullName: row.full_name,
    phone: row.phone,
    hospitalId: row.hospital_id,
    isActive: row.is_active,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at,
    roles: row.roles ?? [],
    canAuthorClinicalRequirements: Boolean(row.can_author_clinical_requirements),
    activeAmbulanceId: row.active_ambulance_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function stripPasswordHash(user: UserWithAuthRecord): PublicUser {
  const { passwordHash: _passwordHash, ...publicUser } = user;
  return publicUser;
}

export class UsersRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async listRoles(client?: DbExecutor): Promise<RoleRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      code: RoleCode;
      name: string;
      description: string;
      is_system_role: boolean;
      can_author_clinical_requirements: boolean;
    }>(`
      SELECT id, code, name, description, is_system_role, can_author_clinical_requirements
      FROM roles
      ORDER BY code ASC
    `);
    return result.rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystemRole: r.is_system_role,
      canAuthorClinicalRequirements: r.can_author_clinical_requirements,
    }));
  }

  async findRolesByCodes(codes: readonly RoleCode[], client?: DbExecutor): Promise<RoleRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      code: RoleCode;
      name: string;
      description: string;
      is_system_role: boolean;
      can_author_clinical_requirements: boolean;
    }>(
      `
      SELECT id, code, name, description, is_system_role, can_author_clinical_requirements
      FROM roles
      WHERE code = ANY($1::text[])
      `,
      [codes],
    );
    return result.rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystemRole: r.is_system_role,
      canAuthorClinicalRequirements: r.can_author_clinical_requirements,
    }));
  }

  async findByEmail(email: string, client?: DbExecutor): Promise<UserWithAuthRecord | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawUserRow>(
      `${USER_SELECT_SQL} WHERE u.email = $1 GROUP BY u.id`,
      [email.trim().toLowerCase()],
    );
    const row = result.rows[0];
    return row ? mapUserRow(row) : null;
  }

  async findById(id: string, client?: DbExecutor): Promise<UserWithAuthRecord | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawUserRow>(
      `${USER_SELECT_SQL} WHERE u.id = $1 GROUP BY u.id`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapUserRow(row) : null;
  }

  async list(query: ListUsersQuery): Promise<{ rows: PublicUser[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.hospitalId) {
      params.push(query.hospitalId);
      conditions.push(`u.hospital_id = $${params.length}`);
    }
    if (query.isActive !== undefined) {
      params.push(query.isActive);
      conditions.push(`u.is_active = $${params.length}`);
    }
    if (query.search) {
      params.push(`%${query.search}%`);
      conditions.push(`(u.email ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`);
    }
    if (query.role) {
      params.push(query.role);
      conditions.push(`EXISTS (
        SELECT 1 FROM user_roles ur2
        JOIN roles r2 ON r2.id = ur2.role_id
        WHERE ur2.user_id = u.id AND r2.code = $${params.length}
      )`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM users u ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const dataParams = [...params, query.limit, offset];
    const dataRes = await this.pool.query<RawUserRow>(
      `
      ${USER_SELECT_SQL}
      ${whereClause}
      GROUP BY u.id
      ORDER BY u.created_at DESC
      LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      rows: dataRes.rows.map((r) => stripPasswordHash(mapUserRow(r))),
      total,
    };
  }

  async insertUser(
    data: {
      email: string;
      passwordHash: string;
      fullName: string;
      phone: string | null;
      hospitalId: string | null;
      mustChangePassword: boolean;
    },
    client: DbExecutor,
  ): Promise<string> {
    const result = await client.query<{ id: string }>(
      `
      INSERT INTO users (email, password_hash, full_name, phone, hospital_id, must_change_password)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id
      `,
      [
        data.email.trim().toLowerCase(),
        data.passwordHash,
        data.fullName,
        data.phone,
        data.hospitalId,
        data.mustChangePassword,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to create user');
    }
    return row.id;
  }

  async updateUser(id: string, input: UpdateUserInput, client: DbExecutor): Promise<void> {
    const fields: string[] = [];
    const params: unknown[] = [];

    if (input.fullName !== undefined) {
      params.push(input.fullName);
      fields.push(`full_name = $${params.length}`);
    }
    if (input.phone !== undefined) {
      params.push(input.phone);
      fields.push(`phone = $${params.length}`);
    }
    if (input.hospitalId !== undefined) {
      params.push(input.hospitalId);
      fields.push(`hospital_id = $${params.length}`);
    }
    if (input.isActive !== undefined) {
      params.push(input.isActive);
      fields.push(`is_active = $${params.length}`);
    }

    if (fields.length === 0) return;

    params.push(id);
    await client.query(
      `UPDATE users SET ${fields.join(', ')} WHERE id = $${params.length}`,
      params,
    );
  }

  async updatePassword(
    id: string,
    passwordHash: string,
    client: DbExecutor,
  ): Promise<void> {
    await client.query(
      `UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2`,
      [passwordHash, id],
    );
  }

  async updateLastLogin(id: string, client?: DbExecutor): Promise<void> {
    const db = client ?? this.pool;
    await db.query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [id]);
  }

  async replaceUserRoles(
    userId: string,
    roleIds: string[],
    assignedBy: string | null,
    client: DbExecutor,
  ): Promise<void> {
    await client.query(`DELETE FROM user_roles WHERE user_id = $1`, [userId]);

    for (const roleId of roleIds) {
      await client.query(
        `
        INSERT INTO user_roles (user_id, role_id, assigned_by)
        VALUES ($1, $2, $3)
        `,
        [userId, roleId, assignedBy],
      );
    }
  }

  async countActiveAdmins(client?: DbExecutor): Promise<number> {
    const db = client ?? this.pool;
    const result = await db.query<{ count: string }>(`
      SELECT COUNT(DISTINCT u.id)::text AS count
      FROM users u
      JOIN user_roles ur ON ur.user_id = u.id
      JOIN roles r ON r.id = ur.role_id
      WHERE u.is_active = TRUE AND r.code = 'ADMIN'
    `);
    return Number(result.rows[0]?.count ?? 0);
  }

  async isUserRosteredOnAmbulance(
    userId: string,
    ambulanceId: string,
    client?: DbExecutor,
  ): Promise<boolean> {
    const db = client ?? this.pool;
    const result = await db.query(
      `
      SELECT 1
      FROM ambulance_crew_assignments
      WHERE user_id = $1 AND ambulance_id = $2 AND is_active = TRUE
      LIMIT 1
      `,
      [userId, ambulanceId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async isUserAssignedToIncident(
    userId: string,
    incidentId: string,
    client?: DbExecutor,
  ): Promise<boolean> {
    const db = client ?? this.pool;
    const result = await db.query(
      `
      SELECT 1
      FROM ambulance_assignments aa
      JOIN ambulance_crew_assignments aca ON aca.ambulance_id = aa.ambulance_id
      WHERE aca.user_id = $1
        AND aca.is_active = TRUE
        AND aa.incident_id = $2
        AND aa.status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
      LIMIT 1
      `,
      [userId, incidentId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async hospitalHasActiveReferralForIncident(
    hospitalId: string,
    incidentId: string,
    client?: DbExecutor,
  ): Promise<boolean> {
    const db = client ?? this.pool;
    const result = await db.query(
      `
      SELECT 1
      FROM referrals
      WHERE hospital_id = $1
        AND incident_id = $2
        AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN')
      LIMIT 1
      `,
      [hospitalId, incidentId],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
