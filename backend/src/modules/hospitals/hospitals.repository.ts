import type { Pool, PoolClient } from 'pg';
import type {
  CapabilityLevel,
  ClinicalCapabilityRecord,
  ClinicalCategoryRecord,
  ContactType,
  CreateHospitalContactInput,
  CreateHospitalInput,
  FacilityType,
  HospitalCapabilityRecord,
  HospitalContactRecord,
  HospitalEquipmentRecord,
  HospitalSpecialistRecord,
  HospitalSummary,
  ListHospitalsQuery,
  OnCallPolicy,
  ServiceSchedule,
  TraumaLevel,
  UpdateHospitalContactInput,
  UpdateHospitalInput,
  UpsertHospitalCapabilitiesInput,
  UpsertHospitalEquipmentInput,
  UpsertHospitalSpecialistsInput,
} from './hospitals.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface RawHospitalRow {
  id: string;
  code: string;
  name: string;
  facility_type: FacilityType;
  address_line: string;
  city: string;
  state: string;
  postal_code: string | null;
  lat: number;
  lng: number;
  emergency_phone: string;
  switchboard_phone: string | null;
  trauma_level: TraumaLevel;
  is_24x7: boolean;
  is_active: boolean;
  is_simulated: boolean;
  directory_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

const HOSPITAL_SELECT_SQL = `
  SELECT
    h.id, h.code, h.name, h.facility_type, h.address_line, h.city, h.state,
    h.postal_code,
    ST_Y(h.location::geometry) AS lat,
    ST_X(h.location::geometry) AS lng,
    h.emergency_phone, h.switchboard_phone, h.trauma_level,
    h.is_24x7, h.is_active, h.is_simulated,
    h.directory_verified_at::text, h.created_at::text, h.updated_at::text
  FROM hospitals h
`;

function mapHospitalRow(row: RawHospitalRow): HospitalSummary {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    facilityType: row.facility_type,
    addressLine: row.address_line,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    latitude: Number(row.lat),
    longitude: Number(row.lng),
    emergencyPhone: row.emergency_phone,
    switchboardPhone: row.switchboard_phone,
    traumaLevel: row.trauma_level,
    is24x7: row.is_24x7,
    isActive: row.is_active,
    isSimulated: row.is_simulated,
    directoryVerifiedAt: row.directory_verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SpatialHospitalRow {
  hospital: HospitalSummary;
  straightLineDistanceMeters: number;
  listedCapabilityCodes: string[];
}

export class HospitalsRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async listCategories(): Promise<ClinicalCategoryRecord[]> {
    const result = await this.pool.query<{
      id: string;
      code: string;
      name: string;
      description: string;
      sort_order: number;
      is_active: boolean;
    }>(`
      SELECT id, code, name, description, sort_order, is_active
      FROM clinical_categories
      ORDER BY sort_order ASC, name ASC
    `);
    return result.rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      sortOrder: r.sort_order,
      isActive: r.is_active,
    }));
  }

  async listCapabilities(): Promise<ClinicalCapabilityRecord[]> {
    const result = await this.pool.query<{
      id: string;
      category_id: string;
      category_code: string;
      category_name: string;
      code: string;
      name: string;
      description: string;
      is_active: boolean;
    }>(`
      SELECT
        cc.id, cc.category_id, cat.code AS category_code, cat.name AS category_name,
        cc.code, cc.name, cc.description, cc.is_active
      FROM clinical_capabilities cc
      JOIN clinical_categories cat ON cat.id = cc.category_id
      ORDER BY cat.sort_order ASC, cc.name ASC
    `);
    return result.rows.map((r) => ({
      id: r.id,
      categoryId: r.category_id,
      categoryCode: r.category_code,
      categoryName: r.category_name,
      code: r.code,
      name: r.name,
      description: r.description,
      isActive: r.is_active,
    }));
  }

  async createCapability(
    data: { categoryId: string; code: string; name: string; description: string },
    client: DbExecutor,
  ): Promise<ClinicalCapabilityRecord> {
    const inserted = await client.query<{ id: string }>(
      `
      INSERT INTO clinical_capabilities (category_id, code, name, description)
      VALUES ($1, UPPER($2), $3, $4)
      RETURNING id
      `,
      [data.categoryId, data.code, data.name, data.description],
    );
    const id = inserted.rows[0]?.id;
    const loaded = await client.query<{
      id: string;
      category_id: string;
      category_code: string;
      category_name: string;
      code: string;
      name: string;
      description: string;
      is_active: boolean;
    }>(
      `
      SELECT
        cc.id, cc.category_id, cat.code AS category_code, cat.name AS category_name,
        cc.code, cc.name, cc.description, cc.is_active
      FROM clinical_capabilities cc
      JOIN clinical_categories cat ON cat.id = cc.category_id
      WHERE cc.id = $1
      `,
      [id],
    );
    const r = loaded.rows[0]!;
    return {
      id: r.id,
      categoryId: r.category_id,
      categoryCode: r.category_code,
      categoryName: r.category_name,
      code: r.code,
      name: r.name,
      description: r.description,
      isActive: r.is_active,
    };
  }

  async list(query: ListHospitalsQuery): Promise<{ rows: HospitalSummary[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.city) {
      params.push(query.city);
      conditions.push(`LOWER(h.city) = LOWER($${params.length})`);
    }
    if (query.traumaLevel) {
      params.push(query.traumaLevel);
      conditions.push(`h.trauma_level = $${params.length}`);
    }
    if (query.isActive !== undefined) {
      params.push(query.isActive);
      conditions.push(`h.is_active = $${params.length}`);
    }
    if (query.search) {
      params.push(`%${query.search}%`);
      conditions.push(`(h.name ILIKE $${params.length} OR h.code ILIKE $${params.length})`);
    }
    if (query.capabilityCode) {
      params.push(query.capabilityCode.toUpperCase());
      conditions.push(`EXISTS (
        SELECT 1
        FROM hospital_capabilities hc
        JOIN clinical_capabilities cc ON cc.id = hc.capability_id
        WHERE hc.hospital_id = h.id
          AND hc.is_listed_active = TRUE
          AND cc.is_active = TRUE
          AND UPPER(cc.code) = $${params.length}
      )`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM hospitals h ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const dataParams = [...params, query.limit, offset];
    const dataRes = await this.pool.query<RawHospitalRow>(
      `
      ${HOSPITAL_SELECT_SQL}
      ${whereClause}
      ORDER BY h.name ASC
      LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return { rows: dataRes.rows.map(mapHospitalRow), total };
  }

  /**
   * PostGIS spatial discovery using GIST-indexed ST_DWithin and ST_Distance.
   * Uses longitude before latitude in ST_MakePoint($lng, $lat).
   * Returns straight-line distance strictly — NOT road ETA.
   */
  async findNearbyWithCapabilities(
    lat: number,
    lng: number,
    radiusMeters: number,
  ): Promise<SpatialHospitalRow[]> {
    const result = await this.pool.query<
      RawHospitalRow & {
        straight_line_distance_m: string;
        listed_capability_codes: string[] | null;
      }
    >(
      `
      SELECT
        h.id, h.code, h.name, h.facility_type, h.address_line, h.city, h.state,
        h.postal_code,
        ST_Y(h.location::geometry) AS lat,
        ST_X(h.location::geometry) AS lng,
        h.emergency_phone, h.switchboard_phone, h.trauma_level,
        h.is_24x7, h.is_active, h.is_simulated,
        h.directory_verified_at::text, h.created_at::text, h.updated_at::text,
        ROUND(
          ST_Distance(
            h.location,
            ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
          )::numeric,
          2
        ) AS straight_line_distance_m,
        COALESCE(
          ARRAY_AGG(DISTINCT UPPER(cc.code)) FILTER (WHERE cc.code IS NOT NULL),
          '{}'
        ) AS listed_capability_codes
      FROM hospitals h
      LEFT JOIN hospital_capabilities hc
        ON hc.hospital_id = h.id AND hc.is_listed_active = TRUE
      LEFT JOIN clinical_capabilities cc
        ON cc.id = hc.capability_id AND cc.is_active = TRUE
      WHERE h.is_active = TRUE
        AND ST_DWithin(
          h.location,
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
          $3
        )
      GROUP BY h.id
      ORDER BY straight_line_distance_m ASC, h.name ASC
      `,
      [lng, lat, radiusMeters], // PostGIS: longitude FIRST, latitude SECOND
    );

    return result.rows.map((row) => ({
      hospital: mapHospitalRow(row),
      straightLineDistanceMeters: Number(row.straight_line_distance_m),
      listedCapabilityCodes: row.listed_capability_codes ?? [],
    }));
  }

  async findById(id: string, client?: DbExecutor): Promise<HospitalSummary | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawHospitalRow>(
      `${HOSPITAL_SELECT_SQL} WHERE h.id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapHospitalRow(row) : null;
  }

  async create(input: CreateHospitalInput, client: DbExecutor): Promise<string> {
    const result = await client.query<{ id: string }>(
      `
      INSERT INTO hospitals (
        code, name, facility_type, address_line, city, state, postal_code,
        location, emergency_phone, switchboard_phone, trauma_level, is_24x7, is_simulated
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        ST_SetSRID(ST_MakePoint($8, $9), 4326)::geography,
        $10, $11, $12, $13, $14
      )
      RETURNING id
      `,
      [
        input.code,
        input.name,
        input.facilityType,
        input.addressLine,
        input.city,
        input.state,
        input.postalCode ?? null,
        input.longitude, // PostGIS: longitude FIRST
        input.latitude,  // PostGIS: latitude SECOND
        input.emergencyPhone,
        input.switchboardPhone ?? null,
        input.traumaLevel ?? 'NONE',
        input.is24x7 ?? true,
        input.isSimulated ?? false,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to create hospital');
    return row.id;
  }

  async update(id: string, input: UpdateHospitalInput, client: DbExecutor): Promise<void> {
    const fields: string[] = [];
    const params: unknown[] = [];

    if (input.name !== undefined) {
      params.push(input.name);
      fields.push(`name = $${params.length}`);
    }
    if (input.facilityType !== undefined) {
      params.push(input.facilityType);
      fields.push(`facility_type = $${params.length}`);
    }
    if (input.addressLine !== undefined) {
      params.push(input.addressLine);
      fields.push(`address_line = $${params.length}`);
    }
    if (input.city !== undefined) {
      params.push(input.city);
      fields.push(`city = $${params.length}`);
    }
    if (input.state !== undefined) {
      params.push(input.state);
      fields.push(`state = $${params.length}`);
    }
    if (input.postalCode !== undefined) {
      params.push(input.postalCode);
      fields.push(`postal_code = $${params.length}`);
    }
    if (input.longitude !== undefined && input.latitude !== undefined) {
      params.push(input.longitude, input.latitude);
      fields.push(
        `location = ST_SetSRID(ST_MakePoint($${params.length - 1}, $${params.length}), 4326)::geography`,
      );
    }
    if (input.emergencyPhone !== undefined) {
      params.push(input.emergencyPhone);
      fields.push(`emergency_phone = $${params.length}`);
    }
    if (input.switchboardPhone !== undefined) {
      params.push(input.switchboardPhone);
      fields.push(`switchboard_phone = $${params.length}`);
    }
    if (input.traumaLevel !== undefined) {
      params.push(input.traumaLevel);
      fields.push(`trauma_level = $${params.length}`);
    }
    if (input.is24x7 !== undefined) {
      params.push(input.is24x7);
      fields.push(`is_24x7 = $${params.length}`);
    }
    if (input.isActive !== undefined) {
      params.push(input.isActive);
      fields.push(`is_active = $${params.length}`);
    }
    if (fields.length === 0) return;

    params.push(id);
    await client.query(`UPDATE hospitals SET ${fields.join(', ')} WHERE id = $${params.length}`, params);
  }

  async getContacts(hospitalId: string, client?: DbExecutor): Promise<HospitalContactRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      hospital_id: string;
      contact_type: ContactType;
      name: string;
      phone: string;
      extension: string | null;
      available_hours: string;
      is_primary: boolean;
      is_active: boolean;
    }>(
      `
      SELECT id, hospital_id, contact_type, name, phone, extension, available_hours, is_primary, is_active
      FROM hospital_contacts
      WHERE hospital_id = $1
      ORDER BY is_primary DESC, contact_type ASC, name ASC
      `,
      [hospitalId],
    );
    return result.rows.map((r) => ({
      id: r.id,
      hospitalId: r.hospital_id,
      contactType: r.contact_type,
      name: r.name,
      phone: r.phone,
      extension: r.extension,
      availableHours: r.available_hours,
      isPrimary: r.is_primary,
      isActive: r.is_active,
    }));
  }

  async createContact(
    hospitalId: string,
    input: CreateHospitalContactInput,
    client: DbExecutor,
  ): Promise<HospitalContactRecord> {
    const result = await client.query<{
      id: string;
      hospital_id: string;
      contact_type: ContactType;
      name: string;
      phone: string;
      extension: string | null;
      available_hours: string;
      is_primary: boolean;
      is_active: boolean;
    }>(
      `
      INSERT INTO hospital_contacts (
        hospital_id, contact_type, name, phone, extension, available_hours, is_primary
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, hospital_id, contact_type, name, phone, extension, available_hours, is_primary, is_active
      `,
      [
        hospitalId,
        input.contactType,
        input.name,
        input.phone,
        input.extension ?? null,
        input.availableHours ?? '24x7',
        input.isPrimary ?? false,
      ],
    );
    const r = result.rows[0]!;
    return {
      id: r.id,
      hospitalId: r.hospital_id,
      contactType: r.contact_type,
      name: r.name,
      phone: r.phone,
      extension: r.extension,
      availableHours: r.available_hours,
      isPrimary: r.is_primary,
      isActive: r.is_active,
    };
  }

  async updateContact(
    hospitalId: string,
    contactId: string,
    input: UpdateHospitalContactInput,
    client: DbExecutor,
  ): Promise<HospitalContactRecord | null> {
    const fields: string[] = [];
    const params: unknown[] = [];

    if (input.contactType !== undefined) {
      params.push(input.contactType);
      fields.push(`contact_type = $${params.length}`);
    }
    if (input.name !== undefined) {
      params.push(input.name);
      fields.push(`name = $${params.length}`);
    }
    if (input.phone !== undefined) {
      params.push(input.phone);
      fields.push(`phone = $${params.length}`);
    }
    if (input.extension !== undefined) {
      params.push(input.extension);
      fields.push(`extension = $${params.length}`);
    }
    if (input.availableHours !== undefined) {
      params.push(input.availableHours);
      fields.push(`available_hours = $${params.length}`);
    }
    if (input.isPrimary !== undefined) {
      params.push(input.isPrimary);
      fields.push(`is_primary = $${params.length}`);
    }
    if (input.isActive !== undefined) {
      params.push(input.isActive);
      fields.push(`is_active = $${params.length}`);
    }
    if (fields.length === 0) return null;

    params.push(contactId, hospitalId);
    const result = await client.query<{
      id: string;
      hospital_id: string;
      contact_type: ContactType;
      name: string;
      phone: string;
      extension: string | null;
      available_hours: string;
      is_primary: boolean;
      is_active: boolean;
    }>(
      `
      UPDATE hospital_contacts
      SET ${fields.join(', ')}
      WHERE id = $${params.length - 1} AND hospital_id = $${params.length}
      RETURNING id, hospital_id, contact_type, name, phone, extension, available_hours, is_primary, is_active
      `,
      params,
    );
    const r = result.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      hospitalId: r.hospital_id,
      contactType: r.contact_type,
      name: r.name,
      phone: r.phone,
      extension: r.extension,
      availableHours: r.available_hours,
      isPrimary: r.is_primary,
      isActive: r.is_active,
    };
  }

  async getCapabilities(hospitalId: string, client?: DbExecutor): Promise<HospitalCapabilityRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      hospital_id: string;
      capability_id: string;
      capability_code: string;
      capability_name: string;
      category_code: string;
      capability_level: CapabilityLevel;
      service_schedule: ServiceSchedule;
      notes: string | null;
      is_listed_active: boolean;
      updated_at: string;
    }>(
      `
      SELECT
        hc.id, hc.hospital_id, hc.capability_id,
        cc.code AS capability_code, cc.name AS capability_name, cat.code AS category_code,
        hc.capability_level, hc.service_schedule, hc.notes, hc.is_listed_active, hc.updated_at::text
      FROM hospital_capabilities hc
      JOIN clinical_capabilities cc ON cc.id = hc.capability_id
      JOIN clinical_categories cat ON cat.id = cc.category_id
      WHERE hc.hospital_id = $1
      ORDER BY cat.sort_order ASC, cc.name ASC
      `,
      [hospitalId],
    );
    return result.rows.map((r) => ({
      id: r.id,
      hospitalId: r.hospital_id,
      capabilityId: r.capability_id,
      capabilityCode: r.capability_code,
      capabilityName: r.capability_name,
      categoryCode: r.category_code,
      capabilityLevel: r.capability_level,
      serviceSchedule: r.service_schedule,
      notes: r.notes,
      isListedActive: r.is_listed_active,
      updatedAt: r.updated_at,
    }));
  }

  async upsertCapabilities(
    hospitalId: string,
    input: UpsertHospitalCapabilitiesInput,
    updatedBy: string,
    client: DbExecutor,
  ): Promise<void> {
    for (const item of input.items) {
      await client.query(
        `
        INSERT INTO hospital_capabilities (
          hospital_id, capability_id, capability_level, service_schedule,
          notes, is_listed_active, last_profile_updated_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (hospital_id, capability_id) DO UPDATE SET
          capability_level = EXCLUDED.capability_level,
          service_schedule = EXCLUDED.service_schedule,
          notes = EXCLUDED.notes,
          is_listed_active = EXCLUDED.is_listed_active,
          last_profile_updated_by = EXCLUDED.last_profile_updated_by
        `,
        [
          hospitalId,
          item.capabilityId,
          item.capabilityLevel,
          item.serviceSchedule,
          item.notes ?? null,
          item.isListedActive,
          updatedBy,
        ],
      );
    }
  }

  async getEquipment(hospitalId: string, client?: DbExecutor): Promise<HospitalEquipmentRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      hospital_id: string;
      equipment_code: string;
      equipment_name: string;
      category: string;
      declared_count: number;
      notes: string | null;
      is_listed_active: boolean;
      updated_at: string;
    }>(
      `
      SELECT
        id, hospital_id, equipment_code, equipment_name, category,
        declared_count, notes, is_listed_active, updated_at::text
      FROM hospital_equipment
      WHERE hospital_id = $1
      ORDER BY category ASC, equipment_name ASC
      `,
      [hospitalId],
    );
    return result.rows.map((r) => ({
      id: r.id,
      hospitalId: r.hospital_id,
      equipmentCode: r.equipment_code,
      equipmentName: r.equipment_name,
      category: r.category,
      declaredCount: r.declared_count,
      notes: r.notes,
      isListedActive: r.is_listed_active,
      updatedAt: r.updated_at,
    }));
  }

  async upsertEquipment(
    hospitalId: string,
    input: UpsertHospitalEquipmentInput,
    updatedBy: string,
    client: DbExecutor,
  ): Promise<void> {
    for (const item of input.items) {
      await client.query(
        `
        INSERT INTO hospital_equipment (
          hospital_id, equipment_code, equipment_name, category,
          declared_count, notes, is_listed_active, last_profile_updated_by
        )
        VALUES ($1, UPPER($2), $3, $4, $5, $6, $7, $8)
        ON CONFLICT (hospital_id, equipment_code) DO UPDATE SET
          equipment_name = EXCLUDED.equipment_name,
          category = EXCLUDED.category,
          declared_count = EXCLUDED.declared_count,
          notes = EXCLUDED.notes,
          is_listed_active = EXCLUDED.is_listed_active,
          last_profile_updated_by = EXCLUDED.last_profile_updated_by
        `,
        [
          hospitalId,
          item.equipmentCode,
          item.equipmentName,
          item.category,
          item.declaredCount,
          item.notes ?? null,
          item.isListedActive,
          updatedBy,
        ],
      );
    }
  }

  async getSpecialists(hospitalId: string, client?: DbExecutor): Promise<HospitalSpecialistRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      hospital_id: string;
      specialty_code: string;
      specialty_name: string;
      declared_count: number;
      on_call_policy: OnCallPolicy;
      notes: string | null;
      is_listed_active: boolean;
      updated_at: string;
    }>(
      `
      SELECT
        id, hospital_id, specialty_code, specialty_name, declared_count,
        on_call_policy, notes, is_listed_active, updated_at::text
      FROM hospital_specialists
      WHERE hospital_id = $1
      ORDER BY specialty_name ASC
      `,
      [hospitalId],
    );
    return result.rows.map((r) => ({
      id: r.id,
      hospitalId: r.hospital_id,
      specialtyCode: r.specialty_code,
      specialtyName: r.specialty_name,
      declaredCount: r.declared_count,
      onCallPolicy: r.on_call_policy,
      notes: r.notes,
      isListedActive: r.is_listed_active,
      updatedAt: r.updated_at,
    }));
  }

  async upsertSpecialists(
    hospitalId: string,
    input: UpsertHospitalSpecialistsInput,
    updatedBy: string,
    client: DbExecutor,
  ): Promise<void> {
    for (const item of input.items) {
      await client.query(
        `
        INSERT INTO hospital_specialists (
          hospital_id, specialty_code, specialty_name, declared_count,
          on_call_policy, notes, is_listed_active, last_profile_updated_by
        )
        VALUES ($1, UPPER($2), $3, $4, $5, $6, $7, $8)
        ON CONFLICT (hospital_id, specialty_code) DO UPDATE SET
          specialty_name = EXCLUDED.specialty_name,
          declared_count = EXCLUDED.declared_count,
          on_call_policy = EXCLUDED.on_call_policy,
          notes = EXCLUDED.notes,
          is_listed_active = EXCLUDED.is_listed_active,
          last_profile_updated_by = EXCLUDED.last_profile_updated_by
        `,
        [
          hospitalId,
          item.specialtyCode,
          item.specialtyName,
          item.declaredCount,
          item.onCallPolicy,
          item.notes ?? null,
          item.isListedActive,
          updatedBy,
        ],
      );
    }
  }
}
