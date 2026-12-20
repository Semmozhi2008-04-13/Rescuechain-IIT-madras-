import { z } from 'zod';

export const CONSCIOUSNESS_LEVELS = [
  'ALERT',
  'VERBAL',
  'PAIN',
  'UNRESPONSIVE',
  'UNKNOWN',
] as const;
export type ConsciousnessLevel = (typeof CONSCIOUSNESS_LEVELS)[number];

export const CAPABILITY_PRIORITIES = ['MANDATORY', 'PREFERRED'] as const;
export type CapabilityPriority = (typeof CAPABILITY_PRIORITIES)[number];

export interface RequiredCapabilityItem {
  capabilityId: string;
  capabilityCode: string;
  capabilityName: string;
  priority: CapabilityPriority;
  notes: string | null;
}

export interface ClinicalRequirementRecord {
  id: string;
  incidentId: string;
  versionNumber: number;
  isCurrent: boolean;
  authoredBy: string;
  authorRoleCode: string;
  consciousnessLevel: ConsciousnessLevel;
  airwayConcern: boolean;
  oxygenRequired: boolean;
  ventilatorLikelyNeeded: boolean;
  stabilizationNotes: string | null;
  clinicalSummary: string | null;
  supersedesId: string | null;
  requiredCapabilities: RequiredCapabilityItem[];
  createdAt: string;
}

export const submitClinicalRequirementsBodySchema = z.object({
  consciousnessLevel: z.enum(CONSCIOUSNESS_LEVELS).default('UNKNOWN'),
  airwayConcern: z.boolean().default(false),
  oxygenRequired: z.boolean().default(false),
  ventilatorLikelyNeeded: z.boolean().default(false),
  stabilizationNotes: z.string().trim().max(500).nullable().optional(),
  clinicalSummary: z.string().trim().max(500).nullable().optional(),
  requiredCapabilities: z
    .array(
      z.object({
        capabilityId: z.string().uuid(),
        priority: z.enum(CAPABILITY_PRIORITIES),
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .default([]),
});

export type SubmitClinicalRequirementsInput = z.infer<typeof submitClinicalRequirementsBodySchema>;
