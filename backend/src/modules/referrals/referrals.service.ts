import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import type { HospitalsRepository } from '../hospitals/hospitals.repository';
import type { IncidentsRepository } from '../incidents/incidents.repository';
import type { RequestActor } from '../users/users.service';
import type { VerificationsRepository } from '../verifications/verifications.repository';
import {
  DEFAULT_READINESS_TTL_MINUTES,
  computeVerificationFreshness,
} from '../verifications/verifications.types';
import type { ReferralsRepository } from './referrals.repository';
import {
  isReferralTransitionAllowed,
  isTransferTransitionAllowed,
  type ReferralActorType,
  type ReferralDetail,
  type ReferralRecord,
  type ReferralStatus,
  type TransferRecord,
  type TransferStatus,
  type TransferType,
} from './referrals.types';

function resolveActorType(actor: RequestActor, isSimulated: boolean): ReferralActorType {
  if (isSimulated) return 'SIMULATED_HOSPITAL';
  if (actor.roles.includes('HOSPITAL_REPRESENTATIVE')) return 'HOSPITAL_STAFF';
  if (actor.roles.includes('CONTROL_ROOM_OPERATOR')) return 'CONTROL_ROOM';
  return 'COORDINATOR';
}

export class ReferralsService {
  constructor(
    private readonly pool: Pool,
    private readonly referralsRepo: ReferralsRepository,
    private readonly incidentsRepo: IncidentsRepository,
    private readonly hospitalsRepo: HospitalsRepository,
    private readonly verificationsRepo: VerificationsRepository,
    private readonly auditService: AuditService,
  ) {}

  async createReferral(
    input: {
      incidentId: string;
      hospitalId: string;
      clinicalRequirementId?: string | null;
      verificationId?: string | null;
      routeEstimateId?: string | null;
      etaMinutesAtCreation?: number | null;
      sendImmediately?: boolean;
      expiresInMinutes?: number;
      notes?: string;
    },
    actor: RequestActor,
  ): Promise<ReferralDetail> {
    return withTransaction(this.pool, async (client) => {
      const incident = await this.incidentsRepo.findById(input.incidentId, client);
      if (!incident) throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');

      const hospital = await this.hospitalsRepo.findById(input.hospitalId, client);
      if (!hospital) throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');

      const initialStatus: ReferralStatus = input.sendImmediately ? 'SENT' : 'DRAFT';
      const expiresAt = input.expiresInMinutes
        ? new Date(Date.now() + input.expiresInMinutes * 60_000)
        : null;

      const referral = await this.referralsRepo.insertReferral(
        {
          incidentId: input.incidentId,
          hospitalId: input.hospitalId,
          clinicalRequirementId: input.clinicalRequirementId ?? null,
          verificationId: input.verificationId ?? null,
          routeEstimateId: input.routeEstimateId ?? null,
          status: initialStatus,
          initiatedBy: actor.id,
          etaMinutesAtCreation: input.etaMinutesAtCreation ?? null,
          expiresAt,
        },
        client,
      );

      const initialEvent = await this.referralsRepo.insertEvent(
        {
          referralId: referral.id,
          fromStatus: null,
          toStatus: initialStatus,
          actorUserId: actor.id,
          actorType: 'COORDINATOR',
          notes: input.notes ?? (initialStatus === 'SENT' ? 'Referral created and sent' : 'Referral drafted'),
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'REFERRAL_CREATED',
          entityType: 'referral',
          entityId: referral.id,
          outcome: 'SUCCESS',
          metadata: {
            incidentId: input.incidentId,
            hospitalId: input.hospitalId,
            status: initialStatus,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return { ...referral, events: [initialEvent] };
    });
  }

  async sendReferral(
    referralId: string,
    notes: string | undefined,
    actor: RequestActor,
  ): Promise<ReferralDetail> {
    return withTransaction(this.pool, async (client) => {
      const referral = await this.referralsRepo.findByIdForUpdate(referralId, client);
      if (!referral) throw AppError.notFound('Referral not found', 'REFERRAL_NOT_FOUND');

      if (!isReferralTransitionAllowed(referral.status, 'SENT')) {
        throw AppError.conflict(
          `Invalid referral transition from ${referral.status} to SENT`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const updated = await this.referralsRepo.updateReferralStatus(
        referralId,
        { status: 'SENT', markSent: true },
        client,
      );
      await this.referralsRepo.insertEvent(
        {
          referralId,
          fromStatus: referral.status,
          toStatus: 'SENT',
          actorUserId: actor.id,
          actorType: 'COORDINATOR',
          notes: notes ?? 'Referral sent to hospital',
        },
        client,
      );

      const events = await this.referralsRepo.getEvents(referralId, client);
      return { ...updated, events };
    });
  }

  /**
   * Records hospital response (VIEWED, ACCEPTED, CONDITIONALLY_ACCEPTED, REJECTED).
   * CRITICAL INVARIANT: Accepting a referral NEVER automatically selects final destination.
   */
  async respondToReferral(
    referralId: string,
    input: {
      response: 'VIEWED' | 'ACCEPTED' | 'CONDITIONALLY_ACCEPTED' | 'REJECTED';
      notes?: string;
      rejectionReason?: string;
      isSimulated?: boolean;
    },
    actor: RequestActor,
    actorHospitalId: string | null,
  ): Promise<ReferralDetail> {
    return withTransaction(this.pool, async (client) => {
      const referral = await this.referralsRepo.findByIdForUpdate(referralId, client);
      if (!referral) throw AppError.notFound('Referral not found', 'REFERRAL_NOT_FOUND');

      // Hospital representatives may respond ONLY to referrals targeting their own hospital.
      if (
        actor.roles.includes('HOSPITAL_REPRESENTATIVE') &&
        !actor.roles.includes('EMERGENCY_COORDINATOR') &&
        actorHospitalId !== referral.hospitalId
      ) {
        throw AppError.forbidden(
          'HOSPITAL_REPRESENTATIVE may only respond to referrals targeting their own hospital',
          'RESOURCE_SCOPE_DENIED',
        );
      }

      if (!isReferralTransitionAllowed(referral.status, input.response)) {
        throw AppError.conflict(
          `Invalid referral transition from ${referral.status} to ${input.response}`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const isSimulated = Boolean(input.isSimulated);
      const updated = await this.referralsRepo.updateReferralStatus(
        referralId,
        {
          status: input.response,
          hospitalResponseNotes: input.notes ?? null,
          rejectionReason: input.response === 'REJECTED' ? input.rejectionReason ?? null : null,
          isSimulatedHospitalResponse: isSimulated,
          markResponded: input.response !== 'VIEWED',
        },
        client,
      );

      await this.referralsRepo.insertEvent(
        {
          referralId,
          fromStatus: referral.status,
          toStatus: input.response,
          actorUserId: actor.id,
          actorType: resolveActorType(actor, isSimulated),
          notes: input.rejectionReason ?? input.notes ?? null,
          isSimulated,
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'REFERRAL_RESPONDED',
          entityType: 'referral',
          entityId: referralId,
          outcome: 'SUCCESS',
          metadata: {
            fromStatus: referral.status,
            toStatus: input.response,
            isSimulated,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const events = await this.referralsRepo.getEvents(referralId, client);
      return { ...updated, events };
    });
  }

  async withdrawReferral(
    referralId: string,
    status: 'CANCELLED' | 'WITHDRAWN',
    reason: string,
    actor: RequestActor,
  ): Promise<ReferralDetail> {
    return withTransaction(this.pool, async (client) => {
      const referral = await this.referralsRepo.findByIdForUpdate(referralId, client);
      if (!referral) throw AppError.notFound('Referral not found', 'REFERRAL_NOT_FOUND');

      if (!isReferralTransitionAllowed(referral.status, status)) {
        throw AppError.conflict(
          `Invalid referral transition from ${referral.status} to ${status}`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const updated = await this.referralsRepo.updateReferralStatus(
        referralId,
        { status, cancellationReason: reason },
        client,
      );
      await this.referralsRepo.insertEvent(
        {
          referralId,
          fromStatus: referral.status,
          toStatus: status,
          actorUserId: actor.id,
          actorType: 'COORDINATOR',
          notes: reason,
        },
        client,
      );

      const events = await this.referralsRepo.getEvents(referralId, client);
      return { ...updated, events };
    });
  }

  /**
   * Explicit HUMAN final destination selection.
   * Never invoked automatically by hospital acceptance or recommendation engine.
   */
  async selectDestination(
    incidentId: string,
    input: {
      hospitalId: string;
      referralId?: string | null;
      rationale: string;
      overrideAcknowledged?: boolean;
      overrideJustification?: string;
      withdrawOtherReferrals?: boolean;
    },
    actor: RequestActor,
    readinessTtlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<{
    incidentId: string;
    selectedHospitalId: string;
    selectedReferralId: string | null;
    isOverride: boolean;
    withdrawnReferralIds: string[];
  }> {
    return withTransaction(this.pool, async (client) => {
      const incident = await this.incidentsRepo.findByIdForUpdate(incidentId, client);
      if (!incident) throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      if (incident.status === 'CLOSED' || incident.status === 'CANCELLED') {
        throw AppError.conflict(
          `Cannot select destination for a ${incident.status} incident`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const hospital = await this.hospitalsRepo.findById(input.hospitalId, client);
      if (!hospital) throw AppError.notFound('Hospital not found', 'HOSPITAL_NOT_FOUND');

      // Check accepted referral OR fresh CONFIRMED_READY verification
      const acceptedReferral = input.referralId
        ? await this.referralsRepo.findByIdForUpdate(input.referralId, client)
        : await this.referralsRepo.findAcceptedForIncidentHospital(incidentId, input.hospitalId, client);

      if (input.referralId && (!acceptedReferral || acceptedReferral.incidentId !== incidentId || acceptedReferral.hospitalId !== input.hospitalId)) {
        throw AppError.badRequest(
          'Provided referralId does not match the specified incident and hospital',
          'REFERRAL_MISMATCH',
        );
      }

      const hasAcceptedReferral =
        acceptedReferral !== null &&
        (acceptedReferral.status === 'ACCEPTED' ||
          acceptedReferral.status === 'CONDITIONALLY_ACCEPTED');

      const latestVerifications = await this.verificationsRepo.getLatestByHospitalForIncident(
        incidentId,
        readinessTtlMinutes,
        client,
      );
      const latestVer = latestVerifications.get(input.hospitalId) ?? null;
      const hasFreshConfirmedReady =
        latestVer !== null &&
        latestVer.responseStatus === 'CONFIRMED_READY' &&
        computeVerificationFreshness(latestVer.verifiedAt, readinessTtlMinutes) === 'FRESH';

      const isOverride = !hasAcceptedReferral && !hasFreshConfirmedReady;
      if (isOverride && (!input.overrideAcknowledged || !input.overrideJustification?.trim())) {
        throw AppError.unprocessable(
          'Selecting a hospital without an accepted referral or fresh CONFIRMED_READY verification requires overrideAcknowledged=true and overrideJustification',
          'OVERRIDE_JUSTIFICATION_REQUIRED',
        );
      }

      let selectedReferralId: string | null = null;
      if (hasAcceptedReferral && acceptedReferral) {
        await this.referralsRepo.updateReferralStatus(
          acceptedReferral.id,
          { status: 'SELECTED_AS_DESTINATION', destinationSelectedBy: actor.id },
          client,
        );
        await this.referralsRepo.insertEvent(
          {
            referralId: acceptedReferral.id,
            fromStatus: acceptedReferral.status,
            toStatus: 'SELECTED_AS_DESTINATION',
            actorUserId: actor.id,
            actorType: actor.roles.includes('CONTROL_ROOM_OPERATOR') ? 'CONTROL_ROOM' : 'COORDINATOR',
            notes: input.rationale,
          },
          client,
        );
        selectedReferralId = acceptedReferral.id;
      }

      await client.query(
        `
        UPDATE incidents
        SET
          selected_hospital_id = $2,
          selected_referral_id = $3,
          destination_selected_by = $4,
          destination_selected_at = NOW(),
          destination_selection_rationale = $5,
          status = CASE
            WHEN status IN ('ON_SCENE', 'COORDINATING_DESTINATION', 'AMBULANCE_ASSIGNED', 'EN_ROUTE_TO_SCENE')
            THEN 'DESTINATION_SELECTED'
            ELSE status
          END
        WHERE id = $1
        `,
        [incidentId, input.hospitalId, selectedReferralId, actor.id, input.rationale],
      );

      await this.incidentsRepo.insertStatusHistory(
        {
          incidentId,
          fromStatus: incident.status,
          toStatus: 'DESTINATION_SELECTED',
          changedBy: actor.id,
          reason: input.rationale,
          metadata: {
            selectedHospitalId: input.hospitalId,
            selectedReferralId,
            isOverride,
          },
        },
        client,
      );

      const withdrawnReferralIds: string[] = [];
      if (input.withdrawOtherReferrals) {
        const others = await this.referralsRepo.listOtherOpenReferrals(
          incidentId,
          selectedReferralId,
          client,
        );
        for (const other of others) {
          await this.referralsRepo.updateReferralStatus(
            other.id,
            {
              status: 'WITHDRAWN',
              cancellationReason: 'Another hospital was selected as final destination',
            },
            client,
          );
          await this.referralsRepo.insertEvent(
            {
              referralId: other.id,
              fromStatus: other.status,
              toStatus: 'WITHDRAWN',
              actorUserId: actor.id,
              actorType: 'COORDINATOR',
              notes: 'Withdrawn after authorised human destination selection',
            },
            client,
          );
          withdrawnReferralIds.push(other.id);
        }
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'DESTINATION_SELECTED',
          entityType: 'incident',
          entityId: incidentId,
          outcome: 'SUCCESS',
          metadata: {
            selectedHospitalId: input.hospitalId,
            selectedReferralId,
            isOverride,
            withdrawnCount: withdrawnReferralIds.length,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return {
        incidentId,
        selectedHospitalId: input.hospitalId,
        selectedReferralId,
        isOverride,
        withdrawnReferralIds,
      };
    });
  }

  async createTransfer(
    input: {
      incidentId: string;
      referralId: string;
      ambulanceId?: string | null;
      fromHospitalId?: string | null;
      toHospitalId: string;
      transferType: TransferType;
      handoverNotes?: string | null;
      isSimulated?: boolean;
    },
    actor: RequestActor,
  ): Promise<TransferRecord> {
    return withTransaction(this.pool, async (client) => {
      const referral = await this.referralsRepo.findById(input.referralId, client);
      if (!referral) throw AppError.notFound('Referral not found', 'REFERRAL_NOT_FOUND');

      if (referral.incidentId !== input.incidentId || referral.hospitalId !== input.toHospitalId) {
        throw AppError.badRequest(
          'Transfer incident/toHospitalId must match the linked referral',
          'TRANSFER_REFERRAL_MISMATCH',
        );
      }

      const transfer = await this.referralsRepo.insertTransfer(
        {
          ...input,
          initiatedBy: actor.id,
          isSimulated: Boolean(input.isSimulated),
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'TRANSFER_CREATED',
          entityType: 'transfer_record',
          entityId: transfer.id,
          outcome: 'SUCCESS',
          metadata: {
            incidentId: input.incidentId,
            referralId: input.referralId,
            transferType: input.transferType,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return transfer;
    });
  }

  async updateTransferStatus(
    transferId: string,
    input: { status: TransferStatus; reason?: string; handoverNotes?: string },
    actor: RequestActor,
  ): Promise<TransferRecord> {
    return withTransaction(this.pool, async (client) => {
      const existing = await this.referralsRepo.findTransferByIdForUpdate(transferId, client);
      if (!existing) throw AppError.notFound('Transfer record not found', 'TRANSFER_NOT_FOUND');

      if (!isTransferTransitionAllowed(existing.status, input.status)) {
        throw AppError.conflict(
          `Invalid transfer status transition from ${existing.status} to ${input.status}`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const updated = await this.referralsRepo.updateTransferStatus(
        transferId,
        {
          status: input.status,
          reason: input.reason ?? null,
          handoverNotes: input.handoverNotes ?? null,
          handoverAcknowledgedBy: input.status === 'COMPLETED' ? actor.id : null,
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'TRANSFER_STATUS_CHANGED',
          entityType: 'transfer_record',
          entityId: transferId,
          outcome: 'SUCCESS',
          metadata: { fromStatus: existing.status, toStatus: input.status },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return updated;
    });
  }

  async getReferralDetail(id: string): Promise<ReferralDetail> {
    const referral = await this.referralsRepo.findById(id);
    if (!referral) throw AppError.notFound('Referral not found', 'REFERRAL_NOT_FOUND');
    const events = await this.referralsRepo.getEvents(id);
    return { ...referral, events };
  }

  async listReferrals(filters: {
    incidentId?: string;
    hospitalId?: string;
    status?: ReferralStatus;
  }): Promise<ReferralRecord[]> {
    return this.referralsRepo.listReferrals(filters);
  }

  async listTransfers(filters: { incidentId?: string; toHospitalId?: string }): Promise<TransferRecord[]> {
    return this.referralsRepo.listTransfers(filters);
  }
}
