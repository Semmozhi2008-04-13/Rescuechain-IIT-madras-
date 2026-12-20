import { z } from 'zod';

export const VERIFICATION_SOURCE_TYPES = [
  'PHONE_VERIFICATION',
  'HOSPITAL_PORTAL',
  'SIMULATED_RESPONSE',
] as const;
export type VerificationSourceType = (typeof VERIFICATION_SOURCE_TYPES)[number];

export const VERIFICATION_RESPONSE_STATUSES = [
  'CONFIRMED_READY',
  'CONDITIONALLY_READY',
  'NOT_READY',
  'UNREACHABLE',
  'PENDING_CALLBACK',
] as const;
export type VerificationResponseStatus = (typeof VERIFICATION_RESPONSE_STATUSES)[number];

export const CHECKLIST_ITEM_CODES = [
  'BED_AVAILABLE',
  'REQUIRED_CAPABILITY_ACTIVE',
  'SPECIALIST_AVAILABLE',
  'EQUIPMENT_OPERATIONAL',
  'ACCEPTING_AMBULANCE',
  'BLOOD_AVAILABLE',
  'OTHER',
] as const;
export type ChecklistItemCode = (typeof CHECKLIST_ITEM_CODES)[number];

export const CHECKLIST_RESULTS = ['YES', 'NO', 'UNCERTAIN', 'NOT_APPLICABLE'] as const;
export type ChecklistResult = (typeof CHECKLIST_RESULTS)[number];

export type VerificationFreshness = 'FRESH' | 'STALE' | 'NONE';

export const DEFAULT_READINESS_TTL_MINUTES = 15;

export function computeVerificationFreshness(
  verifiedAt: string | null | undefined,
  ttlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  nowMs = Date.now(),
): VerificationFreshness {
  if (!verifiedAt) return 'NONE';
  const verifiedMs = new Date(verifiedAt).getTime();
  if (Number.isNaN(verifiedMs)) return 'NONE';
  const ageMinutes = (nowMs - verifiedMs) / (60 * 1000);
  return ageMinutes <= ttlMinutes ? 'FRESH' : 'STALE';
}

export interface VerificationChecklistItemRecord {
  id: string;
  itemCode: ChecklistItemCode;
  capabilityId: string | null;
  result: ChecklistResult;
  detailNotes: string | null;
}

export interface HospitalReadinessVerificationRecord {
  id: string;
  incidentId: string;
  hospitalId: string;
  verifiedBy: string;
  contactId: string | null;
  contactPersonName: string | null;
  contactPhoneUsed: string | null;
  sourceType: VerificationSourceType;
  isSimulated: boolean;
  responseStatus: VerificationResponseStatus;
  estimatedAcceptanceWindowMin: number | null;
  contactNotes: string;
  verifiedAt: string;
  freshness: VerificationFreshness;
  checklist: VerificationChecklistItemRecord[];
  createdAt: string;
}

export const recordVerificationBodySchema = z.object({
  hospitalId: z.string().uuid('Invalid hospital ID'),
  contactId: z.string().uuid().nullable().optional(),
  contactPersonName: z.string().trim().max(150).nullable().optional(),
  contactPhoneUsed: z.string().trim().min(5).max(40).nullable().optional(),
  sourceType: z.enum(VERIFICATION_SOURCE_TYPES).default('PHONE_VERIFICATION'),
  responseStatus: z.enum(VERIFICATION_RESPONSE_STATUSES),
  estimatedAcceptanceWindowMin: z.number().int().min(0).max(240).nullable().optional(),
  contactNotes: z.string().trim().min(2, 'Contact notes are required').max(1000),
  verifiedAt: z.string().datetime({ offset: true }).optional(),
  checklist: z
    .array(
      z.object({
        itemCode: z.enum(CHECKLIST_ITEM_CODES),
        capabilityId: z.string().uuid().nullable().optional(),
        result: z.enum(CHECKLIST_RESULTS),
        detailNotes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .default([]),
});

export type RecordVerificationInput = z.infer<typeof recordVerificationBodySchema>;
