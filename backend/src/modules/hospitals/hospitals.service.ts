import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import type { RequestActor } from '../users/users.service';
import type { HospitalsRepository } from './hospitals.repository';
import {
  evaluateHospitalCapabilityMatch,
  type ClinicalCapabilityRecord,
  type ClinicalCategoryRecord,
  type CreateHospitalContactInput,
  type CreateHospitalInput,
  type HospitalCapabilityRecord,
  type HospitalContactRecord,
  type HospitalDetail,
  type HospitalEquipmentRecord,
  type HospitalSpecialistRecord,
  type HospitalSummary,
  type ListHospitalsQuery,
  type NearbyDiscoveryResult,
  type NearbyHospitalCandidate,
  type NearbyHospitalsQuery,
  type UpdateHospitalContactInput,
  type UpdateHospitalInput,
  type UpsertHospitalCapabilitiesInput,
  type UpsertHospitalEquipmentInput,
  type UpsertHospitalSpecialistsInput,
} from './hospitals.types';

const DISCOVERY_DISCLAIMER =
  'Directory capabilities do NOT establish live operational readiness. Distances are straight-line PostGIS distances, NOT road ETAs. Phone readiness verification is required before destination selection.';

export class HospitalsService {
  constructor(
    private readonly pool: Pool,
    private readonly hospitalsRepo: HospitalsRepository,
    private readonly auditService: AuditService,
  ) {}

  async listCategories(): Promise<ClinicalCategoryRecord[]> {
    return this.hospitalsRepo.listCategories();
  }

  async listCapabilities(): Promise<ClinicalCapabilityRecord[]> {
    return this.hospitalsRepo.listCapabilities();
  }

  async createCapability(
    data: { categoryId: string; code: string; name: string; description: string },
    actor: RequestActor,
  ): Promise<ClinicalCapabilityRecord> {
    return withTransaction(this.pool, async (client) => {
      const capability = await this.hospitalsRepo.createCapability(data, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'CAPABILITY_CREATED',
          entityType: 'clinical_capability',
          entityId: capability.id,
          outcome: 'SUCCESS',
          metadata: { code: capability.code },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
      return capability;
    });
  }

  async listHospitals(query: ListHospitalsQuery): Promise<{ rows: HospitalSummary[]; total: number }> {
    return this.hospitalsRepo.list(query);
  }

  async getHospitalById(id: string): Promise<HospitalDetail> {
    const hospital = await this.hospitalsRepo.findById(id);
    if (!hospital) {
      throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
    }

    const [contacts, capabilities, equipment, specialists] = await Promise.all([
      this.hospitalsRepo.getContacts(id),
      this.hospitalsRepo.getCapabilities(id),
      this.hospitalsRepo.getEquipment(id),
      this.hospitalsRepo.getSpecialists(id),
    ]);

    return {
      ...hospital,
      readinessNotice: 'NOT_VERIFIED_LIVE',
      contacts,
      capabilities,
      equipment,
      specialists,
    };
  }

  /**
   * Filter-first geospatial discovery using PostGIS ST_DWithin & ST_Distance.
   * Partitions results transparently into eligible and excluded lists.
   * NEVER claims listed capabilities equal live readiness or straight-line distance equals road ETA.
   */
  async discoverNearby(query: NearbyHospitalsQuery): Promise<NearbyDiscoveryResult> {
    const rows = await this.hospitalsRepo.findNearbyWithCapabilities(
      query.lat,
      query.lng,
      query.radiusMeters,
    );

    const clinicalFilterApplied = query.mandatoryCapabilities.length > 0;
    const eligible: NearbyHospitalCandidate[] = [];
    const excluded: NearbyHospitalCandidate[] = [];

    for (const row of rows) {
      const match = evaluateHospitalCapabilityMatch(
        row.listedCapabilityCodes,
        query.mandatoryCapabilities,
        query.preferredCapabilities,
      );

      const candidate: NearbyHospitalCandidate = {
        hospital: row.hospital,
        straightLineDistanceMeters: row.straightLineDistanceMeters,
        listedCapabilityCodes: row.listedCapabilityCodes,
        match,
        readinessNotice: 'NOT_VERIFIED_LIVE',
        distanceNotice: 'STRAIGHT_LINE_DISTANCE_NOT_ROAD_ETA',
      };

      if (match.eligible) {
        eligible.push(candidate);
      } else {
        excluded.push(candidate);
      }
    }

    return {
      origin: { latitude: query.lat, longitude: query.lng },
      radiusMeters: query.radiusMeters,
      clinicalFilterApplied,
      mandatoryCapabilities: query.mandatoryCapabilities,
      preferredCapabilities: query.preferredCapabilities,
      eligible,
      excluded,
      disclaimer: DISCOVERY_DISCLAIMER,
    };
  }

  async createHospital(input: CreateHospitalInput, actor: RequestActor): Promise<HospitalDetail> {
    const hospitalId = await withTransaction(this.pool, async (client) => {
      const id = await this.hospitalsRepo.create(input, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_CREATED',
          entityType: 'hospital',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { code: input.code, isSimulated: input.isSimulated ?? false },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
      return id;
    });

    return this.getHospitalById(hospitalId);
  }

  async updateHospital(
    id: string,
    input: UpdateHospitalInput,
    actor: RequestActor,
  ): Promise<HospitalDetail> {
    const isAdmin = actor.roles.includes('ADMIN');
    if (input.isActive !== undefined && !isAdmin) {
      throw AppError.forbidden(
        'Only ADMIN may activate or deactivate hospital directory listings',
        'FORBIDDEN',
      );
    }

    await withTransaction(this.pool, async (client) => {
      const existing = await this.hospitalsRepo.findById(id, client);
      if (!existing) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      await this.hospitalsRepo.update(id, input, client);

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_UPDATED',
          entityType: 'hospital',
          entityId: id,
          outcome: 'SUCCESS',
          metadata: { changedFields: Object.keys(input) },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
    });

    return this.getHospitalById(id);
  }

  async upsertCapabilities(
    hospitalId: string,
    input: UpsertHospitalCapabilitiesInput,
    actor: RequestActor,
  ): Promise<HospitalCapabilityRecord[]> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.hospitalsRepo.findById(hospitalId, client);
      if (!existing) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      await this.hospitalsRepo.upsertCapabilities(hospitalId, input, actor.id, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_CAPABILITIES_UPDATED',
          entityType: 'hospital',
          entityId: hospitalId,
          outcome: 'SUCCESS',
          metadata: { updatedCount: input.items.length },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return this.hospitalsRepo.getCapabilities(hospitalId, client);
    });
  }

  async upsertEquipment(
    hospitalId: string,
    input: UpsertHospitalEquipmentInput,
    actor: RequestActor,
  ): Promise<HospitalEquipmentRecord[]> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.hospitalsRepo.findById(hospitalId, client);
      if (!existing) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      await this.hospitalsRepo.upsertEquipment(hospitalId, input, actor.id, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_EQUIPMENT_UPDATED',
          entityType: 'hospital',
          entityId: hospitalId,
          outcome: 'SUCCESS',
          metadata: { updatedCount: input.items.length },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return this.hospitalsRepo.getEquipment(hospitalId, client);
    });
  }

  async upsertSpecialists(
    hospitalId: string,
    input: UpsertHospitalSpecialistsInput,
    actor: RequestActor,
  ): Promise<HospitalSpecialistRecord[]> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.hospitalsRepo.findById(hospitalId, client);
      if (!existing) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      await this.hospitalsRepo.upsertSpecialists(hospitalId, input, actor.id, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_SPECIALISTS_UPDATED',
          entityType: 'hospital',
          entityId: hospitalId,
          outcome: 'SUCCESS',
          metadata: { updatedCount: input.items.length },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return this.hospitalsRepo.getSpecialists(hospitalId, client);
    });
  }

  async createContact(
    hospitalId: string,
    input: CreateHospitalContactInput,
    actor: RequestActor,
  ): Promise<HospitalContactRecord> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.hospitalsRepo.findById(hospitalId, client);
      if (!existing) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      const contact = await this.hospitalsRepo.createContact(hospitalId, input, client);
      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_CONTACT_CREATED',
          entityType: 'hospital',
          entityId: hospitalId,
          outcome: 'SUCCESS',
          metadata: { contactId: contact.id, contactType: contact.contactType },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
      return contact;
    });
  }

  async updateContact(
    hospitalId: string,
    contactId: string,
    input: UpdateHospitalContactInput,
    actor: RequestActor,
  ): Promise<HospitalContactRecord> {
    return withTransaction(this.pool, async (client) => {
      const updated = await this.hospitalsRepo.updateContact(hospitalId, contactId, input, client);
      if (!updated) {
        throw AppError.notFound('Hospital contact not found', 'HOSPITAL_CONTACT_NOT_FOUND');
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_CONTACT_UPDATED',
          entityType: 'hospital',
          entityId: hospitalId,
          outcome: 'SUCCESS',
          metadata: { contactId, changedFields: Object.keys(input) },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
      return updated;
    });
  }
}
