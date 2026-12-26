import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AmbulancesRepository } from '../ambulances/ambulances.repository';
import type { AmbulanceStatus } from '../ambulances/ambulances.types';
import type { AuditService } from '../audit/audit.service';
import type { RequestActor } from '../users/users.service';
import type { UsersRepository } from '../users/users.repository';
import type { IncidentListScope, IncidentsRepository } from './incidents.repository';
import {
  TERMINAL_ASSIGNMENT_STATUSES,
  isAssignmentTransitionAllowed,
  isIncidentTransitionAllowed,
  type AmbulanceAssignmentRecord,
  type AssignAmbulanceInput,
  type AssignmentStatus,
  type CreateIncidentInput,
  type IncidentDetail,
  type IncidentRecord,
  type IncidentStatus,
  type ListIncidentsQuery,
  type ReassignAmbulanceInput,
  type UpdateAssignmentStatusInput,
  type UpdateIncidentStatusInput,
} from './incidents.types';

const ASSIGNMENT_TO_AMBULANCE_STATUS: Partial<Record<AssignmentStatus, AmbulanceStatus>> = {
  EN_ROUTE_TO_SCENE: 'EN_ROUTE_TO_SCENE',
  ON_SCENE: 'ON_SCENE',
  TRANSPORTING: 'EN_ROUTE_TO_HOSPITAL',
  ARRIVED_AT_HOSPITAL: 'AT_HOSPITAL',
  COMPLETED: 'AVAILABLE',
  REASSIGNED: 'AVAILABLE',
  CANCELLED: 'AVAILABLE',
};

const ASSIGNMENT_TO_INCIDENT_STATUS: Partial<Record<AssignmentStatus, IncidentStatus>> = {
  EN_ROUTE_TO_SCENE: 'EN_ROUTE_TO_SCENE',
  ON_SCENE: 'ON_SCENE',
  TRANSPORTING: 'EN_ROUTE_TO_HOSPITAL',
  ARRIVED_AT_HOSPITAL: 'ARRIVED_AT_HOSPITAL',
  HANDOVER_COMPLETE: 'HANDOVER_COMPLETE',
};

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

export interface IncidentLifecycleEvent {
  type:
    | 'incident:created'
    | 'incident:status_changed'
    | 'ambulance:assigned'
    | 'assignment:status_changed';
  incidentId: string;
  incidentCode?: string;
  ambulanceId?: string | null;
  previousAmbulanceId?: string | null;
  hospitalId?: string | null;
  assignmentId?: string;
  status?: string;
  fromStatus?: string | null;
  toStatus?: string;
  severityLevel?: string;
  isSimulated?: boolean;
  timestamp: string;
}

export class IncidentsService {
  constructor(
    private readonly pool: Pool,
    private readonly incidentsRepo: IncidentsRepository,
    private readonly ambulancesRepo: AmbulancesRepository,
    private readonly usersRepo: UsersRepository,
    private readonly auditService: AuditService,
    private readonly onLifecycleEvent?: (event: IncidentLifecycleEvent) => void,
  ) {}

  async createIncident(
    input: CreateIncidentInput,
    actor: RequestActor,
  ): Promise<IncidentDetail> {
    const created = await withTransaction(this.pool, async (client) => {
      const incident = await this.incidentsRepo.create(input, actor.id, client);

      await this.incidentsRepo.insertStatusHistory(
        {
          incidentId: incident.id,
          fromStatus: null,
          toStatus: 'REPORTED',
          changedBy: actor.id,
          reason: 'Incident created',
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'INCIDENT_CREATED',
          entityType: 'incident',
          entityId: incident.id,
          outcome: 'SUCCESS',
          metadata: {
            incidentCode: incident.incidentCode,
            severityLevel: incident.severityLevel,
            isSimulated: incident.isSimulated,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      const statusHistory = [
        {
          id: 'initial',
          incidentId: incident.id,
          fromStatus: null,
          toStatus: 'REPORTED' as const,
          changedBy: actor.id,
          reason: 'Incident created',
          metadata: {},
          changedAt: incident.createdAt,
        },
      ];

      return {
        ...incident,
        activePrimaryAssignment: null,
        assignments: [],
        statusHistory,
      };
    });

    this.onLifecycleEvent?.({
      type: 'incident:created',
      incidentId: created.id,
      incidentCode: created.incidentCode,
      status: created.status,
      severityLevel: created.severityLevel,
      isSimulated: created.isSimulated,
      timestamp: new Date().toISOString(),
    });

    return created;
  }

  async listIncidents(
    query: ListIncidentsQuery,
    scope: IncidentListScope,
  ): Promise<{ rows: IncidentRecord[]; total: number }> {
    return this.incidentsRepo.list(query, scope);
  }

  async getIncidentDetails(incidentId: string): Promise<IncidentDetail> {
    const incident = await this.incidentsRepo.findById(incidentId);
    if (!incident) {
      throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }

    const [assignments, statusHistory] = await Promise.all([
      this.incidentsRepo.listAssignmentsByIncident(incidentId),
      this.incidentsRepo.getStatusHistory(incidentId),
    ]);

    const activePrimaryAssignment =
      assignments.find(
        (a) => a.isPrimary && !TERMINAL_ASSIGNMENT_STATUSES.includes(a.status),
      ) ?? null;

    return {
      ...incident,
      activePrimaryAssignment,
      assignments,
      statusHistory,
    };
  }

  async updateIncidentStatus(
    incidentId: string,
    input: UpdateIncidentStatusInput,
    actor: RequestActor,
  ): Promise<IncidentDetail> {
    let previousStatus: IncidentStatus | null = null;
    await withTransaction(this.pool, async (client) => {
      const incident = await this.incidentsRepo.findByIdForUpdate(incidentId, client);
      if (!incident) {
        throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
      }
      previousStatus = incident.status;

      if (!isIncidentTransitionAllowed(incident.status, input.status)) {
        throw AppError.conflict(
          `Invalid incident status transition from ${incident.status} to ${input.status}`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const isDiversion =
        input.status === 'COORDINATING_DESTINATION' &&
        (incident.status === 'DESTINATION_SELECTED' || incident.status === 'EN_ROUTE_TO_HOSPITAL');

      if (isDiversion && (!input.reason || input.reason.trim().length < 3)) {
        throw AppError.badRequest(
          'A reason is required when diverting an incident back to destination coordination',
          'REASON_REQUIRED',
        );
      }

      await this.incidentsRepo.updateStatus(
        incidentId,
        input.status,
        input.status === 'CANCELLED' ? input.reason ?? null : null,
        client,
      );

      await this.incidentsRepo.insertStatusHistory(
        {
          incidentId,
          fromStatus: incident.status,
          toStatus: input.status,
          changedBy: actor.id,
          reason: input.reason ?? null,
          metadata: isDiversion ? { diversion: true } : {},
        },
        client,
      );

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: input.status === 'CANCELLED' ? 'INCIDENT_CANCELLED' : 'INCIDENT_STATUS_CHANGED',
          entityType: 'incident',
          entityId: incidentId,
          outcome: 'SUCCESS',
          metadata: { fromStatus: incident.status, toStatus: input.status },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );
    });

    const details = await this.getIncidentDetails(incidentId);
    this.onLifecycleEvent?.({
      type: 'incident:status_changed',
      incidentId: details.id,
      incidentCode: details.incidentCode,
      ambulanceId: details.activePrimaryAssignment?.ambulanceId ?? null,
      hospitalId: details.selectedHospitalId,
      fromStatus: previousStatus,
      toStatus: input.status,
      status: input.status,
      timestamp: new Date().toISOString(),
    });
    return details;
  }

  async assignAmbulance(
    incidentId: string,
    input: AssignAmbulanceInput,
    actor: RequestActor,
  ): Promise<AmbulanceAssignmentRecord> {
    try {
      const createdAssignment = await withTransaction(this.pool, async (client) => {
        const incident = await this.incidentsRepo.findByIdForUpdate(incidentId, client);
        if (!incident) {
          throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
        }
        if (incident.status === 'CLOSED' || incident.status === 'CANCELLED') {
          throw AppError.conflict(
            `Cannot assign an ambulance to a ${incident.status} incident`,
            'INVALID_STATE_TRANSITION',
          );
        }

        const ambulance = await this.ambulancesRepo.findByIdForUpdate(input.ambulanceId, client);
        if (!ambulance) {
          throw AppError.notFound('Ambulance not found', 'AMBULANCE_NOT_FOUND');
        }
        if (!ambulance.isActive) {
          throw AppError.conflict('Ambulance is inactive', 'AMBULANCE_INACTIVE');
        }
        if (ambulance.status !== 'AVAILABLE') {
          throw AppError.conflict(
            `Ambulance ${ambulance.callSign} is not available (current status: ${ambulance.status})`,
            'AMBULANCE_UNAVAILABLE',
          );
        }

        const existingAmbulanceAssignment = await this.incidentsRepo.findActiveAssignmentByAmbulance(
          input.ambulanceId,
          client,
        );
        if (existingAmbulanceAssignment) {
          throw AppError.conflict(
            `Ambulance ${ambulance.callSign} already has an active assignment`,
            'AMBULANCE_ALREADY_ASSIGNED',
          );
        }

        const isPrimary = input.isPrimary ?? true;
        if (isPrimary) {
          const existingPrimary = await this.incidentsRepo.findActivePrimaryAssignment(
            incidentId,
            client,
          );
          if (existingPrimary) {
            throw AppError.conflict(
              'Incident already has an active primary ambulance; use reassign-ambulance to change assignment',
              'PRIMARY_ASSIGNMENT_EXISTS',
            );
          }
        }

        const assignment = await this.incidentsRepo.insertAssignment(
          {
            incidentId,
            ambulanceId: input.ambulanceId,
            isPrimary,
            assignedBy: actor.id,
          },
          client,
        );

        await this.ambulancesRepo.updateStatus(input.ambulanceId, 'ASSIGNED', client);

        if (incident.status === 'REPORTED') {
          await this.incidentsRepo.updateStatus(incidentId, 'AMBULANCE_ASSIGNED', null, client);
          await this.incidentsRepo.insertStatusHistory(
            {
              incidentId,
              fromStatus: 'REPORTED',
              toStatus: 'AMBULANCE_ASSIGNED',
              changedBy: actor.id,
              reason: `Assigned ambulance ${ambulance.callSign}`,
              metadata: { assignmentId: assignment.id, ambulanceId: ambulance.id },
            },
            client,
          );
        }

        await this.auditService.record(
          {
            requestId: actor.requestId,
            actorUserId: actor.id,
            actorRoles: actor.roles,
            action: 'AMBULANCE_ASSIGNED',
            entityType: 'ambulance_assignment',
            entityId: assignment.id,
            outcome: 'SUCCESS',
            metadata: { incidentId, ambulanceId: input.ambulanceId, isPrimary },
            ipAddress: actor.ipAddress,
            userAgent: actor.userAgent,
          },
          client,
        );

        return {
          ...assignment,
          ambulanceCallSign: ambulance.callSign,
          ambulanceType: ambulance.ambulanceType,
        };
      });

      this.onLifecycleEvent?.({
        type: 'ambulance:assigned',
        incidentId,
        ambulanceId: createdAssignment.ambulanceId,
        assignmentId: createdAssignment.id,
        status: createdAssignment.status,
        timestamp: new Date().toISOString(),
      });

      return createdAssignment;
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw AppError.conflict(
          'Conflicting active ambulance assignment detected',
          'ASSIGNMENT_CONFLICT',
        );
      }
      throw error;
    }
  }

  async reassignAmbulance(
    incidentId: string,
    input: ReassignAmbulanceInput,
    actor: RequestActor,
  ): Promise<{
    previousAssignment: AmbulanceAssignmentRecord | null;
    newAssignment: AmbulanceAssignmentRecord;
  }> {
    try {
      const updatedResult = await withTransaction(this.pool, async (client) => {
        const incident = await this.incidentsRepo.findByIdForUpdate(incidentId, client);
        if (!incident) {
          throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
        }
        if (incident.status === 'CLOSED' || incident.status === 'CANCELLED') {
          throw AppError.conflict(
            `Cannot change ambulance assignment for a ${incident.status} incident`,
            'INVALID_STATE_TRANSITION',
          );
        }

        // Identify the active assignment being replaced
        const previousAssignment = input.previousAssignmentId
          ? await this.incidentsRepo.findAssignmentByIdForUpdate(input.previousAssignmentId, client)
          : await this.incidentsRepo.findActivePrimaryAssignment(incidentId, client);

        if (previousAssignment) {
          if (previousAssignment.incidentId !== incidentId) {
            throw AppError.badRequest(
              'Previous assignment does not belong to this incident',
              'ASSIGNMENT_MISMATCH',
            );
          }
          if (TERMINAL_ASSIGNMENT_STATUSES.includes(previousAssignment.status)) {
            throw AppError.conflict(
              `Previous assignment is already in terminal status ${previousAssignment.status}`,
              'INVALID_STATE_TRANSITION',
            );
          }
          if (previousAssignment.ambulanceId === input.newAmbulanceId) {
            throw AppError.badRequest(
              'New ambulance must differ from the currently assigned ambulance',
              'SAME_AMBULANCE_REASSIGNMENT',
            );
          }
        }

        // Lock ambulances in deterministic ID order to eliminate deadlocks during concurrent swaps.
        const ambulanceIdsToLock = [
          input.newAmbulanceId,
          ...(previousAssignment ? [previousAssignment.ambulanceId] : []),
        ].sort();

        const lockedAmbulances = new Map<string, Awaited<ReturnType<AmbulancesRepository['findByIdForUpdate']>>>();
        for (const ambId of ambulanceIdsToLock) {
          lockedAmbulances.set(ambId, await this.ambulancesRepo.findByIdForUpdate(ambId, client));
        }

        const newAmbulance = lockedAmbulances.get(input.newAmbulanceId);
        if (!newAmbulance) {
          throw AppError.notFound('New ambulance not found', 'AMBULANCE_NOT_FOUND');
        }
        if (!newAmbulance.isActive) {
          throw AppError.conflict('New ambulance is inactive', 'AMBULANCE_INACTIVE');
        }
        if (newAmbulance.status !== 'AVAILABLE') {
          throw AppError.conflict(
            `Ambulance ${newAmbulance.callSign} is not available (current status: ${newAmbulance.status})`,
            'AMBULANCE_UNAVAILABLE',
          );
        }

        const conflict = await this.incidentsRepo.findActiveAssignmentByAmbulance(
          input.newAmbulanceId,
          client,
        );
        if (conflict) {
          throw AppError.conflict(
            `Ambulance ${newAmbulance.callSign} already has an active assignment`,
            'AMBULANCE_ALREADY_ASSIGNED',
          );
        }

        let updatedPrevious: AmbulanceAssignmentRecord | null = null;
        if (previousAssignment) {
          updatedPrevious = await this.incidentsRepo.updateAssignmentStatus(
            previousAssignment.id,
            'REASSIGNED',
            input.reason,
            client,
          );
          await this.ambulancesRepo.updateStatus(previousAssignment.ambulanceId, 'AVAILABLE', client);
        }

        const isPrimary = previousAssignment ? previousAssignment.isPrimary : (input.isPrimary ?? true);
        const newAssignment = await this.incidentsRepo.insertAssignment(
          {
            incidentId,
            ambulanceId: input.newAmbulanceId,
            isPrimary,
            assignedBy: actor.id,
          },
          client,
        );
        await this.ambulancesRepo.updateStatus(input.newAmbulanceId, 'ASSIGNED', client);

        if (incident.status === 'REPORTED') {
          await this.incidentsRepo.updateStatus(incidentId, 'AMBULANCE_ASSIGNED', null, client);
          await this.incidentsRepo.insertStatusHistory(
            {
              incidentId,
              fromStatus: 'REPORTED',
              toStatus: 'AMBULANCE_ASSIGNED',
              changedBy: actor.id,
              reason: input.reason,
            },
            client,
          );
        }

        await this.auditService.record(
          {
            requestId: actor.requestId,
            actorUserId: actor.id,
            actorRoles: actor.roles,
            action: 'AMBULANCE_REASSIGNED',
            entityType: 'incident',
            entityId: incidentId,
            outcome: 'SUCCESS',
            metadata: {
              previousAssignmentId: previousAssignment?.id ?? null,
              previousAmbulanceId: previousAssignment?.ambulanceId ?? null,
              newAssignmentId: newAssignment.id,
              newAmbulanceId: input.newAmbulanceId,
            },
            ipAddress: actor.ipAddress,
            userAgent: actor.userAgent,
          },
          client,
        );

        return {
          previousAssignment: updatedPrevious,
          newAssignment: {
            ...newAssignment,
            ambulanceCallSign: newAmbulance.callSign,
            ambulanceType: newAmbulance.ambulanceType,
          },
        };
      });

      this.onLifecycleEvent?.({
        type: 'ambulance:assigned',
        incidentId,
        ambulanceId: updatedResult.newAssignment.ambulanceId,
        previousAmbulanceId: updatedResult.previousAssignment?.ambulanceId ?? null,
        assignmentId: updatedResult.newAssignment.id,
        status: updatedResult.newAssignment.status,
        timestamp: new Date().toISOString(),
      });

      return updatedResult;
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw AppError.conflict(
          'Conflicting active ambulance assignment detected during reassignment',
          'ASSIGNMENT_CONFLICT',
        );
      }
      throw error;
    }
  }

  async updateAssignmentStatus(
    assignmentId: string,
    input: UpdateAssignmentStatusInput,
    actor: RequestActor,
  ): Promise<AmbulanceAssignmentRecord> {
    let previousAssignmentStatus: AssignmentStatus | null = null;
    const updated = await withTransaction(this.pool, async (client) => {
      const assignment = await this.incidentsRepo.findAssignmentByIdForUpdate(assignmentId, client);
      if (!assignment) {
        throw AppError.notFound('Assignment not found', 'ASSIGNMENT_NOT_FOUND');
      }
      previousAssignmentStatus = assignment.status;

      const isControlRoomOrAdmin =
        actor.roles.includes('ADMIN') || actor.roles.includes('CONTROL_ROOM_OPERATOR');

      // Cancelling/reassigning requires control-room authority.
      if ((input.status === 'CANCELLED' || input.status === 'REASSIGNED') && !isControlRoomOrAdmin) {
        throw AppError.forbidden(
          'Only CONTROL_ROOM_OPERATOR or ADMIN may cancel or reassign an assignment',
          'FORBIDDEN',
        );
      }

      // Crew members may update ONLY assignments belonging to their actively rostered ambulance.
      if (!isControlRoomOrAdmin) {
        const rostered = await this.usersRepo.isUserRosteredOnAmbulance(
          actor.id,
          assignment.ambulanceId,
          client,
        );
        if (!rostered) {
          throw AppError.forbidden(
            'Access restricted to assignments for your actively rostered ambulance',
            'RESOURCE_SCOPE_DENIED',
          );
        }
      }

      if (!isAssignmentTransitionAllowed(assignment.status, input.status)) {
        throw AppError.conflict(
          `Invalid assignment status transition from ${assignment.status} to ${input.status}`,
          'INVALID_STATE_TRANSITION',
        );
      }

      const updated = await this.incidentsRepo.updateAssignmentStatus(
        assignmentId,
        input.status,
        input.reason ?? null,
        client,
      );

      const nextAmbulanceStatus = ASSIGNMENT_TO_AMBULANCE_STATUS[input.status];
      if (nextAmbulanceStatus) {
        await this.ambulancesRepo.updateStatus(assignment.ambulanceId, nextAmbulanceStatus, client);
      }

      const mappedIncidentStatus = ASSIGNMENT_TO_INCIDENT_STATUS[input.status];
      if (assignment.isPrimary && mappedIncidentStatus) {
        const incident = await this.incidentsRepo.findByIdForUpdate(assignment.incidentId, client);
        if (incident && isIncidentTransitionAllowed(incident.status, mappedIncidentStatus)) {
          await this.incidentsRepo.updateStatus(incident.id, mappedIncidentStatus, null, client);
          await this.incidentsRepo.insertStatusHistory(
            {
              incidentId: incident.id,
              fromStatus: incident.status,
              toStatus: mappedIncidentStatus,
              changedBy: actor.id,
              reason: `Synced from assignment status ${input.status}`,
              metadata: { assignmentId },
            },
            client,
          );
        }
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'ASSIGNMENT_STATUS_CHANGED',
          entityType: 'ambulance_assignment',
          entityId: assignmentId,
          outcome: 'SUCCESS',
          metadata: {
            incidentId: assignment.incidentId,
            fromStatus: assignment.status,
            toStatus: input.status,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return updated;
    });

    const parentIncident = await this.incidentsRepo.findById(updated.incidentId);
    this.onLifecycleEvent?.({
      type: 'assignment:status_changed',
      incidentId: updated.incidentId,
      ambulanceId: updated.ambulanceId,
      hospitalId: parentIncident?.selectedHospitalId ?? null,
      assignmentId: updated.id,
      fromStatus: previousAssignmentStatus,
      toStatus: updated.status,
      status: updated.status,
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  async getAssignmentHistory(incidentId: string): Promise<AmbulanceAssignmentRecord[]> {
    const incident = await this.incidentsRepo.findById(incidentId);
    if (!incident) {
      throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }
    return this.incidentsRepo.listAssignmentsByIncident(incidentId);
  }
}
