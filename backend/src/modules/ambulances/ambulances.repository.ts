import type { Pool, PoolClient } from 'pg';
import {
  computeLocationFreshness,
  type AmbulanceLocationHistoryRecord,
  type AmbulanceLocationSnapshot,
  type AmbulanceRecord,
  type AmbulanceStatus,
  type AmbulanceType,
  type AmbulanceWithLocation,
  type AssignCrewInput,
  type CreateAmbulanceInput,
  type CrewAssignmentRecord,
  type CrewRole,
  type GpsSource,
  type ListAmbulancesQuery,
  type LocationHistoryQuery,
  type RecordGpsLocationInput,
  type UpdateAmbulanceInput,
} from './ambulances.types';

type DbExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface RawAmbulanceRow {
  id: string;
  vehicle_number: string;
  call_sign: string;
  ambulance_type: AmbulanceType;
  home_station_name: string;
  home_lat: number | null;
  home_lng: number | null;
  status: AmbulanceStatus;
  is_active: boolean;
  is_simulated: boolean;
  created_at: string;
  updated_at: string;
  loc_lat: number | null;
  loc_lng: number | null;
  accuracy_meters: string | null;
  speed_kmh: string | null;
  heading_degrees: string | null;
  loc_source: 'BROWSER_GPS' | 'DEVICE_GPS' | 'SIMULATED_GPS' | null;
  loc_is_simulated: boolean | null;
  recorded_at: string | null;
  received_at: string | null;
}

const AMBULANCE_WITH_LOCATION_SELECT = `
  SELECT
    a.id,
    a.vehicle_number,
    a.call_sign,
    a.ambulance_type,
    a.home_station_name,
    CASE WHEN a.home_location IS NOT NULL THEN ST_Y(a.home_location::geometry) ELSE NULL END AS home_lat,
    CASE WHEN a.home_location IS NOT NULL THEN ST_X(a.home_location::geometry) ELSE NULL END AS home_lng,
    a.status,
    a.is_active,
    a.is_simulated,
    a.created_at::text,
    a.updated_at::text,
    CASE WHEN acl.location IS NOT NULL THEN ST_Y(acl.location::geometry) ELSE NULL END AS loc_lat,
    CASE WHEN acl.location IS NOT NULL THEN ST_X(acl.location::geometry) ELSE NULL END AS loc_lng,
    acl.accuracy_meters::text,
    acl.speed_kmh::text,
    acl.heading_degrees::text,
    acl.source AS loc_source,
    acl.is_simulated AS loc_is_simulated,
    acl.recorded_at::text,
    acl.received_at::text
  FROM ambulances a
  LEFT JOIN ambulance_current_locations acl ON acl.ambulance_id = a.id
`;

function mapAmbulanceRow(row: RawAmbulanceRow): AmbulanceWithLocation {
  return {
    id: row.id,
    vehicleNumber: row.vehicle_number,
    callSign: row.call_sign,
    ambulanceType: row.ambulance_type,
    homeStationName: row.home_station_name,
    homeLatitude: row.home_lat !== null ? Number(row.home_lat) : null,
    homeLongitude: row.home_lng !== null ? Number(row.home_lng) : null,
    status: row.status,
    isActive: row.is_active,
    isSimulated: row.is_simulated,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    currentLocation:
      row.loc_lat !== null &&
      row.loc_lng !== null &&
      row.loc_source !== null &&
      row.recorded_at !== null &&
      row.received_at !== null
        ? (() => {
            const { freshness, ageSeconds } = computeLocationFreshness(row.recorded_at);
            return {
              latitude: Number(row.loc_lat),
              longitude: Number(row.loc_lng),
              accuracyMeters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
              speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
              headingDegrees: row.heading_degrees !== null ? Number(row.heading_degrees) : null,
              source: row.loc_source,
              isSimulated: Boolean(row.loc_is_simulated),
              recordedAt: row.recorded_at,
              receivedAt: row.received_at,
              freshness,
              ageSeconds,
            };
          })()
        : null,
  };
}

export class AmbulancesRepository {
  constructor(private readonly pool: Pick<Pool, 'query'>) {}

  async list(query: ListAmbulancesQuery): Promise<{ rows: AmbulanceWithLocation[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.status) {
      params.push(query.status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (query.ambulanceType) {
      params.push(query.ambulanceType);
      conditions.push(`a.ambulance_type = $${params.length}`);
    }
    if (query.isActive !== undefined) {
      params.push(query.isActive);
      conditions.push(`a.is_active = $${params.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ambulances a ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const dataParams = [...params, query.limit, offset];
    const dataRes = await this.pool.query<RawAmbulanceRow>(
      `
      ${AMBULANCE_WITH_LOCATION_SELECT}
      ${whereClause}
      ORDER BY a.call_sign ASC
      LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return { rows: dataRes.rows.map(mapAmbulanceRow), total };
  }

  async listAvailable(): Promise<AmbulanceWithLocation[]> {
    const result = await this.pool.query<RawAmbulanceRow>(`
      ${AMBULANCE_WITH_LOCATION_SELECT}
      WHERE a.is_active = TRUE
        AND a.status = 'AVAILABLE'
        AND NOT EXISTS (
          SELECT 1
          FROM ambulance_assignments aa
          WHERE aa.ambulance_id = a.id
            AND aa.status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
        )
      ORDER BY a.call_sign ASC
    `);
    return result.rows.map(mapAmbulanceRow);
  }

  async findById(id: string, client?: DbExecutor): Promise<AmbulanceWithLocation | null> {
    const db = client ?? this.pool;
    const result = await db.query<RawAmbulanceRow>(
      `${AMBULANCE_WITH_LOCATION_SELECT} WHERE a.id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapAmbulanceRow(row) : null;
  }

  async findByIdForUpdate(id: string, client: DbExecutor): Promise<AmbulanceRecord | null> {
    const result = await client.query<{
      id: string;
      vehicle_number: string;
      call_sign: string;
      ambulance_type: AmbulanceType;
      home_station_name: string;
      home_lat: number | null;
      home_lng: number | null;
      status: AmbulanceStatus;
      is_active: boolean;
      is_simulated: boolean;
      created_at: string;
      updated_at: string;
    }>(
      `
      SELECT
        id, vehicle_number, call_sign, ambulance_type, home_station_name,
        CASE WHEN home_location IS NOT NULL THEN ST_Y(home_location::geometry) ELSE NULL END AS home_lat,
        CASE WHEN home_location IS NOT NULL THEN ST_X(home_location::geometry) ELSE NULL END AS home_lng,
        status, is_active, is_simulated, created_at::text, updated_at::text
      FROM ambulances
      WHERE id = $1
      FOR UPDATE
      `,
      [id],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      vehicleNumber: row.vehicle_number,
      callSign: row.call_sign,
      ambulanceType: row.ambulance_type,
      homeStationName: row.home_station_name,
      homeLatitude: row.home_lat !== null ? Number(row.home_lat) : null,
      homeLongitude: row.home_lng !== null ? Number(row.home_lng) : null,
      status: row.status,
      isActive: row.is_active,
      isSimulated: row.is_simulated,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async insert(input: CreateAmbulanceInput, client: DbExecutor): Promise<string> {
    const hasHomeCoords =
      input.homeLatitude !== undefined &&
      input.homeLatitude !== null &&
      input.homeLongitude !== undefined &&
      input.homeLongitude !== null;

    const result = await client.query<{ id: string }>(
      `
      INSERT INTO ambulances (
        vehicle_number, call_sign, ambulance_type, home_station_name, home_location, is_simulated
      )
      VALUES (
        $1, $2, $3, $4,
        CASE
          WHEN $5::double precision IS NOT NULL AND $6::double precision IS NOT NULL
          THEN ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography
          ELSE NULL
        END,
        $7
      )
      RETURNING id
      `,
      [
        input.vehicleNumber,
        input.callSign,
        input.ambulanceType,
        input.homeStationName,
        hasHomeCoords ? input.homeLongitude : null, // PostGIS: longitude FIRST
        hasHomeCoords ? input.homeLatitude : null,  // PostGIS: latitude SECOND
        input.isSimulated ?? false,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to create ambulance');
    return row.id;
  }

  async update(id: string, input: UpdateAmbulanceInput, client: DbExecutor): Promise<void> {
    const fields: string[] = [];
    const params: unknown[] = [];

    if (input.ambulanceType !== undefined) {
      params.push(input.ambulanceType);
      fields.push(`ambulance_type = $${params.length}`);
    }
    if (input.homeStationName !== undefined) {
      params.push(input.homeStationName);
      fields.push(`home_station_name = $${params.length}`);
    }
    if (input.status !== undefined) {
      params.push(input.status);
      fields.push(`status = $${params.length}`);
    }
    if (input.isActive !== undefined) {
      params.push(input.isActive);
      fields.push(`is_active = $${params.length}`);
    }
    if (fields.length === 0) return;

    params.push(id);
    await client.query(`UPDATE ambulances SET ${fields.join(', ')} WHERE id = $${params.length}`, params);
  }

  async updateStatus(id: string, status: AmbulanceStatus, client: DbExecutor): Promise<void> {
    await client.query(`UPDATE ambulances SET status = $1 WHERE id = $2`, [status, id]);
  }

  async getActiveCrew(ambulanceId: string, client?: DbExecutor): Promise<CrewAssignmentRecord[]> {
    const db = client ?? this.pool;
    const result = await db.query<{
      id: string;
      ambulance_id: string;
      user_id: string;
      full_name: string;
      crew_role: CrewRole;
      shift_start: string;
      shift_end: string | null;
      is_active: boolean;
      assigned_by: string | null;
      created_at: string;
    }>(
      `
      SELECT
        aca.id, aca.ambulance_id, aca.user_id, u.full_name, aca.crew_role,
        aca.shift_start::text, aca.shift_end::text, aca.is_active,
        aca.assigned_by, aca.created_at::text
      FROM ambulance_crew_assignments aca
      JOIN users u ON u.id = aca.user_id
      WHERE aca.ambulance_id = $1 AND aca.is_active = TRUE
      ORDER BY aca.shift_start DESC
      `,
      [ambulanceId],
    );

    return result.rows.map((r) => ({
      id: r.id,
      ambulanceId: r.ambulance_id,
      userId: r.user_id,
      userFullName: r.full_name,
      crewRole: r.crew_role,
      shiftStart: r.shift_start,
      shiftEnd: r.shift_end,
      isActive: r.is_active,
      assignedBy: r.assigned_by,
      createdAt: r.created_at,
    }));
  }

  async findActiveAmbulanceByUserId(userId: string): Promise<AmbulanceWithLocation | null> {
    const result = await this.pool.query<RawAmbulanceRow>(
      `
      ${AMBULANCE_WITH_LOCATION_SELECT}
      JOIN ambulance_crew_assignments aca ON aca.ambulance_id = a.id
      WHERE aca.user_id = $1 AND aca.is_active = TRUE
      LIMIT 1
      `,
      [userId],
    );
    const row = result.rows[0];
    return row ? mapAmbulanceRow(row) : null;
  }

  async assignCrew(
    ambulanceId: string,
    input: AssignCrewInput,
    assignedBy: string,
    client: DbExecutor,
  ): Promise<CrewAssignmentRecord> {
    const result = await client.query<{
      id: string;
      ambulance_id: string;
      user_id: string;
      crew_role: CrewRole;
      shift_start: string;
      shift_end: string | null;
      is_active: boolean;
      assigned_by: string | null;
      created_at: string;
    }>(
      `
      INSERT INTO ambulance_crew_assignments (ambulance_id, user_id, crew_role, assigned_by)
      VALUES ($1, $2, $3, $4)
      RETURNING
        id, ambulance_id, user_id, crew_role, shift_start::text, shift_end::text,
        is_active, assigned_by, created_at::text
      `,
      [ambulanceId, input.userId, input.crewRole, assignedBy],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to assign ambulance crew');
    return {
      id: row.id,
      ambulanceId: row.ambulance_id,
      userId: row.user_id,
      crewRole: row.crew_role,
      shiftStart: row.shift_start,
      shiftEnd: row.shift_end,
      isActive: row.is_active,
      assignedBy: row.assigned_by,
      createdAt: row.created_at,
    };
  }

  async endCrewShift(
    ambulanceId: string,
    crewAssignmentId: string,
    client: DbExecutor,
  ): Promise<CrewAssignmentRecord | null> {
    const result = await client.query<{
      id: string;
      ambulance_id: string;
      user_id: string;
      crew_role: CrewRole;
      shift_start: string;
      shift_end: string | null;
      is_active: boolean;
      assigned_by: string | null;
      created_at: string;
    }>(
      `
      UPDATE ambulance_crew_assignments
      SET is_active = FALSE, shift_end = NOW()
      WHERE id = $1 AND ambulance_id = $2 AND is_active = TRUE
      RETURNING
        id, ambulance_id, user_id, crew_role, shift_start::text, shift_end::text,
        is_active, assigned_by, created_at::text
      `,
      [crewAssignmentId, ambulanceId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      ambulanceId: row.ambulance_id,
      userId: row.user_id,
      crewRole: row.crew_role,
      shiftStart: row.shift_start,
      shiftEnd: row.shift_end,
      isActive: row.is_active,
      assignedBy: row.assigned_by,
      createdAt: row.created_at,
    };
  }

  async findActiveIncidentIdForAmbulance(
    ambulanceId: string,
    client: DbExecutor,
  ): Promise<string | null> {
    const result = await client.query<{ incident_id: string }>(
      `
      SELECT incident_id
      FROM ambulance_assignments
      WHERE ambulance_id = $1
        AND status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
      ORDER BY is_primary DESC, assigned_at DESC
      LIMIT 1
      `,
      [ambulanceId],
    );
    return result.rows[0]?.incident_id ?? null;
  }

  async insertLocationHistory(
    ambulanceId: string,
    incidentId: string | null,
    input: RecordGpsLocationInput,
    isSimulated: boolean,
    recordedByUserId: string,
    client: DbExecutor,
  ): Promise<AmbulanceLocationHistoryRecord> {
    const result = await client.query<{
      id: string;
      ambulance_id: string;
      incident_id: string | null;
      lat: number;
      lng: number;
      accuracy_meters: string | null;
      speed_kmh: string | null;
      heading_degrees: string | null;
      source: GpsSource;
      is_simulated: boolean;
      recorded_at: string;
      received_at: string;
      recorded_by_user_id: string | null;
    }>(
      `
      INSERT INTO ambulance_location_history (
        ambulance_id, incident_id, location, accuracy_meters, speed_kmh,
        heading_degrees, source, is_simulated, recorded_at, recorded_by_user_id
      )
      VALUES (
        $1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography,
        $5, $6, $7, $8, $9, $10, $11
      )
      RETURNING
        id, ambulance_id, incident_id,
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        accuracy_meters::text, speed_kmh::text, heading_degrees::text,
        source, is_simulated, recorded_at::text, received_at::text, recorded_by_user_id
      `,
      [
        ambulanceId,
        incidentId,
        input.longitude, // PostGIS: longitude FIRST
        input.latitude,  // PostGIS: latitude SECOND
        input.accuracyMeters ?? null,
        input.speedKmh ?? null,
        input.headingDegrees ?? null,
        input.source,
        isSimulated,
        input.recordedAt,
        recordedByUserId,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Failed to insert ambulance location history');
    return {
      id: row.id,
      ambulanceId: row.ambulance_id,
      incidentId: row.incident_id,
      latitude: Number(row.lat),
      longitude: Number(row.lng),
      accuracyMeters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
      speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
      headingDegrees: row.heading_degrees !== null ? Number(row.heading_degrees) : null,
      source: row.source,
      isSimulated: row.is_simulated,
      recordedAt: row.recorded_at,
      receivedAt: row.received_at,
      recordedByUserId: row.recorded_by_user_id,
    };
  }

  /**
   * Conditionally updates ambulance_current_locations ONLY if incoming recorded_at >= stored recorded_at.
   * Prevents out-of-order packets from moving live map markers backward.
   */
  async upsertCurrentLocationIfNewer(
    ambulanceId: string,
    input: RecordGpsLocationInput,
    isSimulated: boolean,
    updatedByUserId: string,
    client: DbExecutor,
  ): Promise<AmbulanceLocationSnapshot | null> {
    const result = await client.query<{
      lat: number;
      lng: number;
      accuracy_meters: string | null;
      speed_kmh: string | null;
      heading_degrees: string | null;
      source: GpsSource;
      is_simulated: boolean;
      recorded_at: string;
      received_at: string;
    }>(
      `
      INSERT INTO ambulance_current_locations (
        ambulance_id, location, accuracy_meters, speed_kmh, heading_degrees,
        source, is_simulated, recorded_at, received_at, updated_by_user_id
      )
      VALUES (
        $1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
        $4, $5, $6, $7, $8, $9, NOW(), $10
      )
      ON CONFLICT (ambulance_id) DO UPDATE SET
        location = EXCLUDED.location,
        accuracy_meters = EXCLUDED.accuracy_meters,
        speed_kmh = EXCLUDED.speed_kmh,
        heading_degrees = EXCLUDED.heading_degrees,
        source = EXCLUDED.source,
        is_simulated = EXCLUDED.is_simulated,
        recorded_at = EXCLUDED.recorded_at,
        received_at = NOW(),
        updated_by_user_id = EXCLUDED.updated_by_user_id
      WHERE EXCLUDED.recorded_at >= ambulance_current_locations.recorded_at
      RETURNING
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        accuracy_meters::text, speed_kmh::text, heading_degrees::text,
        source, is_simulated, recorded_at::text, received_at::text
      `,
      [
        ambulanceId,
        input.longitude, // PostGIS: longitude FIRST
        input.latitude,  // PostGIS: latitude SECOND
        input.accuracyMeters ?? null,
        input.speedKmh ?? null,
        input.headingDegrees ?? null,
        input.source,
        isSimulated,
        input.recordedAt,
        updatedByUserId,
      ],
    );
    const row = result.rows[0];
    if (!row) return null;
    const { freshness, ageSeconds } = computeLocationFreshness(row.recorded_at);
    return {
      latitude: Number(row.lat),
      longitude: Number(row.lng),
      accuracyMeters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
      speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
      headingDegrees: row.heading_degrees !== null ? Number(row.heading_degrees) : null,
      source: row.source,
      isSimulated: row.is_simulated,
      recordedAt: row.recorded_at,
      receivedAt: row.received_at,
      freshness,
      ageSeconds,
    };
  }

  async getCurrentLocation(
    ambulanceId: string,
    client?: DbExecutor,
  ): Promise<AmbulanceLocationSnapshot | null> {
    const db = client ?? this.pool;
    const result = await db.query<{
      lat: number;
      lng: number;
      accuracy_meters: string | null;
      speed_kmh: string | null;
      heading_degrees: string | null;
      source: GpsSource;
      is_simulated: boolean;
      recorded_at: string;
      received_at: string;
    }>(
      `
      SELECT
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        accuracy_meters::text, speed_kmh::text, heading_degrees::text,
        source, is_simulated, recorded_at::text, received_at::text
      FROM ambulance_current_locations
      WHERE ambulance_id = $1
      `,
      [ambulanceId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const { freshness, ageSeconds } = computeLocationFreshness(row.recorded_at);
    return {
      latitude: Number(row.lat),
      longitude: Number(row.lng),
      accuracyMeters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
      speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
      headingDegrees: row.heading_degrees !== null ? Number(row.heading_degrees) : null,
      source: row.source,
      isSimulated: row.is_simulated,
      recordedAt: row.recorded_at,
      receivedAt: row.received_at,
      freshness,
      ageSeconds,
    };
  }

  async getLocationHistory(
    ambulanceId: string,
    query: LocationHistoryQuery,
  ): Promise<{ rows: AmbulanceLocationHistoryRecord[]; total: number }> {
    const conditions: string[] = ['ambulance_id = $1'];
    const params: unknown[] = [ambulanceId];

    if (query.incidentId) {
      params.push(query.incidentId);
      conditions.push(`incident_id = $${params.length}`);
    }
    if (query.from) {
      params.push(query.from);
      conditions.push(`recorded_at >= $${params.length}`);
    }
    if (query.to) {
      params.push(query.to);
      conditions.push(`recorded_at <= $${params.length}`);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countRes = await this.pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ambulance_location_history ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.count ?? 0);

    const offset = (query.page - 1) * query.limit;
    const dataParams = [...params, query.limit, offset];
    const dataRes = await this.pool.query<{
      id: string;
      ambulance_id: string;
      incident_id: string | null;
      lat: number;
      lng: number;
      accuracy_meters: string | null;
      speed_kmh: string | null;
      heading_degrees: string | null;
      source: GpsSource;
      is_simulated: boolean;
      recorded_at: string;
      received_at: string;
      recorded_by_user_id: string | null;
    }>(
      `
      SELECT
        id, ambulance_id, incident_id,
        ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
        accuracy_meters::text, speed_kmh::text, heading_degrees::text,
        source, is_simulated, recorded_at::text, received_at::text, recorded_by_user_id
      FROM ambulance_location_history
      ${whereClause}
      ORDER BY recorded_at DESC
      LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}
      `,
      dataParams,
    );

    return {
      rows: dataRes.rows.map((row) => ({
        id: row.id,
        ambulanceId: row.ambulance_id,
        incidentId: row.incident_id,
        latitude: Number(row.lat),
        longitude: Number(row.lng),
        accuracyMeters: row.accuracy_meters !== null ? Number(row.accuracy_meters) : null,
        speedKmh: row.speed_kmh !== null ? Number(row.speed_kmh) : null,
        headingDegrees: row.heading_degrees !== null ? Number(row.heading_degrees) : null,
        source: row.source,
        isSimulated: row.is_simulated,
        recordedAt: row.recorded_at,
        receivedAt: row.received_at,
        recordedByUserId: row.recorded_by_user_id,
      })),
      total,
    };
  }
}
