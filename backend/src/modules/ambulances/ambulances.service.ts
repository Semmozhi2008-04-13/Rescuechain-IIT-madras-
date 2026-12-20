import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import type { RequestActor } from '../users/users.service';
import type { AmbulancesRepository } from './ambulances.repository';
import type {
  AmbulanceDetail,
  AmbulanceLocationBroadcastEvent,
  AmbulanceLocationHistoryRecord,
  AmbulanceLocationSnapshot,
  AmbulanceWithLocation,
  AssignCrewInput,
  CreateAmbulanceInput,
  CrewAssignmentRecord,
  ListAmbulancesQuery,
  LocationHistoryQuery,
  RecordGpsLocationInput,
  UpdateAmbulanceInput,
} from './ambulances.types';

export type LocationBroadcastCallback = (event: AmbulanceLocationBroadcastEvent) => void;

export class AmbulancesService {
  constructor(
    private readonly pool: Pool,
    private readonly ambulancesRepo: AmbulancesRepository,
    private readonly auditService: AuditService,
    private readonly onLocationUpdated?: LocationBroadcastCallback,
  ) {}

  async list(query: ListAmbulancesQuery): Promise<{ rows: AmbulanceWithLocation[]; total: number }> {
    return this.ambulancesRepo.list(query);
  }

  async listAvailable(): Promise<AmbulanceWithLocation[]> {
    return this.ambulancesRepo.listAvailable();
  }

  async getMyActiveAmbulance(userId: string): Promise<AmbulanceDetail> {
    const ambulance = await this.ambulancesRepo.findActiveAmbulanceByUserId(userId);
    if (!ambulance) {
      throw AppError.notFound('No active ambulance assignment found for your shift', 'NO_ACTIVE_AMBULANCE');
    }
    const activeCrew = await this.ambulancesRepo.getActiveCrew(ambulance.id);
    return { ...ambulance, activeCrew };
  }

  async getById(id: string): Promise<AmbulanceDetail> {
    const ambulance = await this.ambulancesRepo.findById(id);
    if (!ambulance) {
      throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
    }
    const activeCrew = await this.ambulancesRepo.getActiveCrew(id);
    return { ...ambulance, activeCrew };
  }

  async create(input: CreateAmbulanceInput, actor: RequestActor): Promise<AmbulanceDetail> {
    return withTransaction(this.pool, async (client) => {
      const id = await this.ambulancesRepo.insert(input, client);

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'AMBULANCE_CREATED',
          entityType: 'ambulance',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { callSign: input.callSign, ambulanceType: input.ambulanceType },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const created = await this.ambulancesRepo.findById(id, client);
      if (!created) throw AppError.internal('Created ambulance could not be loaded');
      return { ...created, activeCrew: [] };
    });
  }

  async update(
    id: string,
    input: UpdateAmbulanceInput,
    actor: RequestActor,
  ): Promise<AmbulanceDetail> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.ambulancesRepo.findByIdForUpdate(id, client);
      if (!existing) {
        throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
      }

      if (
        input.status &&
        existing.status !== 'AVAILABLE' &&
        existing.status !== 'OUT_OF_SERVICE'
      ) {
        throw AppError.conflict(
          `Cannot manually set status to ${input.status} while ambulance is ${existing.status}`,
          'AMBULANCE_BUSY',
        );
      }

      await this.ambulancesRepo.update(id, input, client);

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'AMBULANCE_UPDATED',
          entityType: 'ambulance',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { changedFields: Object.keys(input) },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const updated = await this.ambulancesRepo.findById(id, client);
      if (!updated) throw AppError.internal('Updated ambulance could not be loaded');
      const activeCrew = await this.ambulancesRepo.getActiveCrew(id, client);
      return { ...updated, activeCrew };
    });
  }

  async assignCrew(
    ambulanceId: string,
    input: AssignCrewInput,
    actor: RequestActor,
  ): Promise<CrewAssignmentRecord> {
    return withTransaction(this.pool, async (client) => {
      const ambulance = await this.ambulancesRepo.findByIdForUpdate(ambulanceId, client);
      if (!ambulance) {
        throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
      }
      if (!ambulance.isActive) {
        throw AppError.conflict('Cannot assign crew to an inactive ambulance', 'AMBULANCE_INACTIVE');
      }

      const crew = await this.ambulancesRepo.assignCrew(ambulanceId, input, actor.id, client);

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'AMBULANCE_CREW_ASSIGNED',
          entityType: 'ambulance',
          entityId: ambulanceId,
          outcome: 'SUCCESS',
          metadata: { crewUserId: input.userId, crewRole: input.crewRole },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return crew;
    });
  }

  async endCrewShift(
    ambulanceId: string,
    crewAssignmentId: string,
    actor: RequestActor,
  ): Promise<CrewAssignmentRecord> {
    return withTransaction(this.pool, async (client) => {
      const ended = await this.ambulancesRepo.endCrewShift(ambulanceId, crewAssignmentId, client);
      if (!ended) {
        throw AppError.notFound('Active crew assignment not found', 'CREW_ASSIGNMENT_NOT_FOUND');
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'AMBULANCE_CREW_ENDED',
          entityType: 'ambulance',
          entityId: ambulanceId,
          outcome: 'SUCCESS',
          metadata: { crewAssignmentId, crewUserId: ended.userId },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return ended;
    });
  }

  async recordLocation(
    ambulanceId: string,
    input: RecordGpsLocationInput,
    actor: RequestActor,
  ): Promise<{
    currentLocation: AmbulanceLocationSnapshot | null;
    historyRecordId: string;
    incidentId: string | null;
    updatedCurrent: boolean;
  }> {
    const isControlRoomOnly =
      actor.roles.includes('CONTROL_ROOM_OPERATOR') &&
      !actor.roles.includes('MEDICAL_STAFF') &&
      !actor.roles.includes('AMBULANCE_DRIVER');

    if (isControlRoomOnly && input.source !== 'SIMULATED_GPS') {
      throw AppError.forbidden(
        'Control room operators may only ingest SIMULATED_GPS coordinates',
        'SIMULATED_SOURCE_REQUIRED',
      );
    }

    const isSimulated = input.source === 'SIMULATED_GPS' ? true : Boolean(input.isSimulated);

    const txResult = await withTransaction(this.pool, async (client) => {
      const ambulance = await this.ambulancesRepo.findById(ambulanceId, client);
      if (!ambulance) {
        throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
      }
      if (!ambulance.isActive) {
        throw AppError.conflict('Cannot record GPS for an inactive ambulance', 'AMBULANCE_INACTIVE');
      }

      const incidentId = await this.ambulancesRepo.findActiveIncidentIdForAmbulance(
        ambulanceId,
        client,
      );

      const historyRecord = await this.ambulancesRepo.insertLocationHistory(
        ambulanceId,
        incidentId,
        input,
        isSimulated,
        actor.id,
        client,
      );

      const upsertedCurrent = await this.ambulancesRepo.upsertCurrentLocationIfNewer(
        ambulanceId,
        input,
        isSimulated,
        actor.id,
        client,
      );

      const currentLocation =
        upsertedCurrent ?? (await this.ambulancesRepo.getCurrentLocation(ambulanceId, client));

      return {
        callSign: ambulance.callSign,
        incidentId,
        historyRecordId: historyRecord.id,
        updatedCurrent: upsertedCurrent !== null,
        currentLocation,
      };
    });

    // Broadcast ONLY after transaction commit and ONLY when live location actually advanced.
    if (txResult.updatedCurrent && txResult.currentLocation && this.onLocationUpdated) {
      this.onLocationUpdated({
        ambulanceId,
        callSign: txResult.callSign,
        incidentId: txResult.incidentId,
        latitude: txResult.currentLocation.latitude,
        longitude: txResult.currentLocation.longitude,
        accuracyMeters: txResult.currentLocation.accuracyMeters,
        speedKmh: txResult.currentLocation.speedKmh,
        headingDegrees: txResult.currentLocation.headingDegrees,
        source: txResult.currentLocation.source,
        isSimulated: txResult.currentLocation.isSimulated,
        freshness: txResult.currentLocation.freshness,
        recordedAt: txResult.currentLocation.recordedAt,
        receivedAt: txResult.currentLocation.receivedAt,
      });
    }

    return {
      currentLocation: txResult.currentLocation,
      historyRecordId: txResult.historyRecordId,
      incidentId: txResult.incidentId,
      updatedCurrent: txResult.updatedCurrent,
    };
  }

  async getLocationHistory(
    ambulanceId: string,
    query: LocationHistoryQuery,
  ): Promise<{ rows: AmbulanceLocationHistoryRecord[]; total: number }> {
    const ambulance = await this.ambulancesRepo.findById(ambulanceId);
    if (!ambulance) {
      throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
    }
    return this.ambulancesRepo.getLocationHistory(ambulanceId, query);
  }
}
