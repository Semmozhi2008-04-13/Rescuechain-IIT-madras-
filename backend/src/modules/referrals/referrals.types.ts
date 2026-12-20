import { z } from 'zod';

export const REFERRAL_STATUSES = [
  'DRAFT',
  'SENT',
  'VIEWED',
  'ACCEPTED',
  'CONDITIONALLY_ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'SELECTED_AS_DESTINATION',
  'PATIENT_EN_ROUTE',
  'ARRIVED',
  'HANDOVER_COMPLETED',
  'CANCELLED',
  'WITHDRAWN',
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_ACTOR_TYPES = [
  'COORDINATOR',
  'CONTROL_ROOM',
  'HOSPITAL_STAFF',
  'SYSTEM',
  'SIMULATED_HOSPITAL',
] as const;
export type ReferralActorType = (typeof REFERRAL_ACTOR_TYPES)[number];

/**
 * Controlled referral lifecycle transitions.
 * CRITICAL INVARIANT: ACCEPTED / CONDITIONALLY_ACCEPTED does NOT automatically select destination.
 * Moving to SELECTED_AS_DESTINATION is permitted ONLY via explicit human selectDestination action.
 */
export const ALLOWED_REFERRAL_TRANSITIONS: Record<ReferralStatus, readonly ReferralStatus[]> = {
  DRAFT: ['SENT', 'CANCELLED'],
  SENT: ['VIEWED', 'ACCEPTED', 'CONDITIONALLY_ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN'],
  VIEWED: ['ACCEPTED', 'CONDITIONALLY_ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN'],
  ACCEPTED: ['SELECTED_AS_DESTINATION', 'WITHDRAWN', 'CANCELLED'],
  CONDITIONALLY_ACCEPTED: ['SELECTED_AS_DESTINATION', 'WITHDRAWN', 'CANCELLED'],
  SELECTED_AS_DESTINATION: ['PATIENT_EN_ROUTE', 'WITHDRAWN', 'CANCELLED'],
  PATIENT_EN_ROUTE: ['ARRIVED', 'WITHDRAWN'],
  ARRIVED: ['HANDOVER_COMPLETED'],
  HANDOVER_COMPLETED: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  WITHDRAWN: [],
};

export function isReferralTransitionAllowed(from: ReferralStatus, to: ReferralStatus): boolean {
  return ALLOWED_REFERRAL_TRANSITIONS[from].includes(to);
}

export const TRANSFER_TYPES = ['PRIMARY_TRANSPORT', 'INTER_HOSPITAL'] as const;
export type TransferType = (typeof TRANSFER_TYPES)[number];

export const TRANSFER_STATUSES = [
  'PLANNED',
  'IN_TRANSIT',
  'ARRIVED',
  'HANDOVER_IN_PROGRESS',
  'COMPLETED',
  'ABORTED',
  'DIVERTED',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const ALLOWED_TRANSFER_TRANSITIONS: Record<TransferStatus, readonly TransferStatus[]> = {
  PLANNED: ['IN_TRANSIT', 'ABORTED'],
  IN_TRANSIT: ['ARRIVED', 'DIVERTED', 'ABORTED'],
  ARRIVED: ['HANDOVER_IN_PROGRESS', 'COMPLETED', 'ABORTED'],
  HANDOVER_IN_PROGRESS: ['COMPLETED', 'ABORTED'],
  COMPLETED: [],
  ABORTED: [],
  DIVERTED: [],
};

export function isTransferTransitionAllowed(from: TransferStatus, to: TransferStatus): boolean {
  return ALLOWED_TRANSFER_TRANSITIONS[from].includes(to);
}

export interface ReferralRecord {
  id: string;
  referralCode: string;
  incidentId: string;
  hospitalId: string;
  clinicalRequirementId: string | null;
  verificationId: string | null;
  routeEstimateId: string | null;
  status: ReferralStatus;
  isSimulatedHospitalResponse: boolean;
  initiatedBy: string;
  destinationSelectedBy: string | null;
  destinationSelectedAt: string | null;
  etaMinutesAtCreation: number | null;
  hospitalResponseNotes: string | null;
  rejectionReason: string | null;
  cancellationReason: string | null;
  expiresAt: string | null;
  sentAt: string | null;
  respondedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralEventRecord {
  id: string;
  referralId: string;
  fromStatus: ReferralStatus | null;
  toStatus: ReferralStatus;
  actorUserId: string;
  actorType: ReferralActorType;
  notes: string | null;
  metadata: Record<string, unknown>;
  isSimulated: boolean;
  occurredAt: string;
}

export interface ReferralDetail extends ReferralRecord {
  events: ReferralEventRecord[];
}

export interface TransferRecord {
  id: string;
  transferCode: string;
  incidentId: string;
  referralId: string;
  ambulanceId: string | null;
  fromHospitalId: string | null;
  toHospitalId: string;
  transferType: TransferType;
  status: TransferStatus;
  initiatedBy: string;
  handoverAcknowledgedBy: string | null;
  departedAt: string | null;
  arrivedAt: string | null;
  handoverCompletedAt: string | null;
  abortedReason: string | null;
  handoverNotes: string | null;
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export const createReferralBodySchema = z.object({
  incidentId: z.string().uuid(),
  hospitalId: z.string().uuid(),
  clinicalRequirementId: z.string().uuid().nullable().optional(),
  verificationId: z.string().uuid().nullable().optional(),
  routeEstimateId: z.string().uuid().nullable().optional(),
  etaMinutesAtCreation: z.number().int().min(0).max(600).nullable().optional(),
  sendImmediately: z.boolean().default(false),
  expiresInMinutes: z.number().int().min(5).max(240).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const respondReferralBodySchema = z
  .object({
    response: z.enum(['VIEWED', 'ACCEPTED', 'CONDITIONALLY_ACCEPTED', 'REJECTED']),
    notes: z.string().trim().max(500).optional(),
    rejectionReason: z.string().trim().min(3).max(500).optional(),
    isSimulated: z.boolean().default(false),
  })
  .refine(
    (data) => data.response !== 'REJECTED' || (data.rejectionReason && data.rejectionReason.length > 0),
    {
      path: ['rejectionReason'],
      message: 'rejectionReason is required when rejecting a referral',
    },
  );

export const withdrawReferralBodySchema = z.object({
  status: z.enum(['CANCELLED', 'WITHDRAWN']),
  reason: z.string().trim().min(3).max(500),
});

export const selectDestinationBodySchema = z
  .object({
    hospitalId: z.string().uuid(),
    referralId: z.string().uuid().nullable().optional(),
    rationale: z.string().trim().min(5, 'Selection rationale is required').max(1000),
    overrideAcknowledged: z.boolean().default(false),
    overrideJustification: z.string().trim().max(1000).optional(),
    withdrawOtherReferrals: z.boolean().default(false),
  })
  .refine(
    (data) =>
      !data.overrideAcknowledged ||
      (data.overrideJustification !== undefined && data.overrideJustification.trim().length >= 5),
    {
      path: ['overrideJustification'],
      message: 'overrideJustification is required when acknowledging an override',
    },
  );

export const createTransferBodySchema = z
  .object({
    incidentId: z.string().uuid(),
    referralId: z.string().uuid(),
    ambulanceId: z.string().uuid().nullable().optional(),
    fromHospitalId: z.string().uuid().nullable().optional(),
    toHospitalId: z.string().uuid(),
    transferType: z.enum(TRANSFER_TYPES),
    handoverNotes: z.string().trim().max(500).nullable().optional(),
    isSimulated: z.boolean().default(false),
  })
  .refine(
    (data) => data.transferType !== 'INTER_HOSPITAL' || Boolean(data.fromHospitalId),
    {
      path: ['fromHospitalId'],
      message: 'fromHospitalId is required for INTER_HOSPITAL transfers',
    },
  );

export const updateTransferStatusBodySchema = z
  .object({
    status: z.enum(TRANSFER_STATUSES),
    reason: z.string().trim().min(3).max(500).optional(),
    handoverNotes: z.string().trim().max(500).optional(),
  })
  .refine(
    (data) =>
      (data.status !== 'ABORTED' && data.status !== 'DIVERTED') ||
      (data.reason !== undefined && data.reason.length > 0),
    {
      path: ['reason'],
      message: 'A reason is required when aborting or diverting a transfer',
    },
  );
