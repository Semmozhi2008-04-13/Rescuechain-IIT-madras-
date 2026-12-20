import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import type { HospitalsRepository } from '../hospitals/hospitals.repository';
import type { IncidentsRepository } from '../incidents/incidents.repository';
import type { RequestActor } from '../users/users.service';
import type { VerificationsRepository } from './verifications.repository';
import {
  DEFAULT_READINESS_TTL_MINUTES,
  type HospitalReadinessVerificationRecord,
  type RecordVerificationInput,
} from './verifications.types';

export class VerificationsService {
  constructor(
    private readonly pool: Pool,
    private readonly verificationsRepo: VerificationsRepository,
    private readonly incidentsRepo: IncidentsRepository,
    private readonly hospitalsRepo: HospitalsRepository,
    private readonly auditService: AuditService,
  ) {}

  async recordVerification(
    incidentId: string,
    input: RecordVerificationInput,
    actor: RequestActor,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<HospitalReadinessVerificationRecord> {
    const isSimulated = input.sourceType === 'SIMULATED_RESPONSE';

    return withTransaction(this.pool, async (client) => {
      const incident = await this.incidentsRepo.findById(incidentId, client);
      if (!incident) {
        throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }

      const hospital = await this.hospitalsRepo.findById(input.hospitalId, client);
      if (!hospital) {
        throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');
      }

      // Append-only: never overwrites previous verification records for this incident/hospital.
      const record = await this.verificationsRepo.insertAppendOnly(
        incidentId,
        actor.id,
        input,
        isSimulated,
        client,
        ttlMinutes,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'HOSPITAL_VERIFICATION_RECORDED',
          entityType: 'hospital_readiness_verification',
          entityId: record.id,
          outcome: 'SUCCESS',
          metadata: {
            incidentId,
            hospitalId: input.hospitalId,
            responseStatus: input.responseStatus,
            sourceType: input.sourceType,
            isSimulated,
            checklistCount: input.checklist.length,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return record;
    });
  }

  async listByIncident(
    incidentId: string,
    hospitalId?: string,
    ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<HospitalReadinessVerificationRecord[]> {
    const incident = await this.incidentsRepo.findById(incidentId);
    if (!incident) {
      throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }
    return this.verificationsRepo.listByIncident(incidentId, hospitalId, ttlMinutes);
  }
}
