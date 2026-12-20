import { z } from 'zod';
import {
  ASSIGNMENT_STATUSES,
  INCIDENT_STATUSES,
  PATIENT_AGE_GROUPS,
  PATIENT_SEX_CODES,
  SEVERITY_LEVELS,
} from './incidents.types';

export const incidentIdParamSchema = z.object({
  id: z.string().uuid('Invalid incident ID'),
});

export const assignmentIdParamSchema = z.object({
  assignmentId: z.string().uuid('Invalid assignment ID'),
});

export const listIncidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(INCIDENT_STATUSES).optional(),
  severityLevel: z.enum(SEVERITY_LEVELS).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const createIncidentBodySchema = z.object({
  incidentType: z.string().trim().min(2).max(80),
  severityLevel: z.enum(SEVERITY_LEVELS),
  latitude: z.number().min(-90, 'Latitude must be between -90 and 90').max(90).finite(),
  longitude: z.number().min(-180, 'Longitude must be between -180 and 180').max(180).finite(),
  addressSummary: z.string().trim().min(3).max(255),
  landmark: z.string().trim().max(150).nullable().optional(),
  callerSummary: z.string().trim().max(500).nullable().optional(),
  patientCount: z.number().int().min(1).max(500).default(1),
  patientAgeGroup: z.enum(PATIENT_AGE_GROUPS).nullable().optional(),
  patientSexCode: z.enum(PATIENT_SEX_CODES).nullable().optional(),
  isSimulated: z.boolean().optional(),
});

export const updateIncidentStatusBodySchema = z
  .object({
    status: z.enum(INCIDENT_STATUSES),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .refine(
    (data) => data.status !== 'CANCELLED' || (data.reason !== undefined && data.reason.length > 0),
    {
      path: ['reason'],
      message: 'A reason is required when cancelling an incident',
    },
  );

export const assignAmbulanceBodySchema = z.object({
  ambulanceId: z.string().uuid('Invalid ambulance ID'),
  isPrimary: z.boolean().default(true),
});

export const reassignAmbulanceBodySchema = z.object({
  newAmbulanceId: z.string().uuid('Invalid new ambulance ID'),
  previousAssignmentId: z.string().uuid('Invalid previous assignment ID').optional(),
  reason: z.string().trim().min(3, 'Reason is required when changing an assignment').max(500),
  isPrimary: z.boolean().default(true),
});

export const updateAssignmentStatusBodySchema = z
  .object({
    status: z.enum(ASSIGNMENT_STATUSES),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .refine(
    (data) =>
      (data.status !== 'CANCELLED' && data.status !== 'REASSIGNED') ||
      (data.reason !== undefined && data.reason.length > 0),
    {
      path: ['reason'],
      message: 'A reason is required when cancelling or reassigning an assignment',
    },
  );
