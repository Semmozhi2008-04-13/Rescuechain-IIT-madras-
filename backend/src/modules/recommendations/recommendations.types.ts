import { z } from 'zod';
import type { HospitalSummary } from '../hospitals/hospitals.types';
import type { RouteEstimateRecord } from '../routing/routing.types';
import type {
  HospitalReadinessVerificationRecord,
  VerificationFreshness,
  VerificationResponseStatus,
} from '../verifications/verifications.types';

export const RECOMMENDATION_ALGORITHM_VERSION = 'filter-first-rank-second-v1';
export const RECOMMENDATION_DISCLAIMER =
  'Advisory evidence only. RescueChain never automatically selects a hospital destination and never marks unverified hospitals as confirmed ready. OSRM road ETAs are non-traffic-aware. Authorised human confirmation is required.';

export type EvidenceCategory =
  | 'VERIFIED_READY'
  | 'CONDITIONALLY_READY'
  | 'UNVERIFIED_OR_STALE'
  | 'NOT_READY'
  | 'EXCLUDED';

export interface RecommendationCandidateInput {
  hospital: HospitalSummary;
  straightLineDistanceMeters: number;
  listedCapabilityCodes: string[];
  mandatoryMatchedCodes: string[];
  mandatoryTotalCount: number;
  missingMandatoryCodes: string[];
  missingMandatoryCapabilityIds: string[];
  preferredMatchedCodes: string[];
  routeEstimate: RouteEstimateRecord | null;
  latestVerification: HospitalReadinessVerificationRecord | null;
  verificationFreshness: VerificationFreshness;
}

export interface RankedRecommendationItem {
  hospital: HospitalSummary;
  category: EvidenceCategory;
  eligibilityStatus: 'ELIGIBLE' | 'EXCLUDED_MISSING_CAPABILITY';
  evidenceTier: 1 | 2 | 3 | 4 | null;
  rankPosition: number | null;
  mandatoryMatchedCount: number;
  mandatoryTotalCount: number;
  preferredMatchedCount: number;
  missingMandatoryCodes: string[];
  missingMandatoryCapabilityIds: string[];
  straightLineDistanceMeters: number;
  roadDistanceMeters: number | null;
  roadDurationSeconds: number | null;
  routeProvider: string | null;
  isFallbackEstimate: boolean;
  routeEstimateId: string | null;
  latestVerificationId: string | null;
  verificationFreshness: VerificationFreshness;
  verificationResponseStatus: VerificationResponseStatus | null;
  inclusionOrExclusionReason: string;
  requiresPhoneVerification: boolean;
}

export interface GroupedRecommendations {
  verifiedReady: RankedRecommendationItem[];
  conditionallyReady: RankedRecommendationItem[];
  unverifiedOrStale: RankedRecommendationItem[];
  notReady: RankedRecommendationItem[];
  excluded: RankedRecommendationItem[];
}

/**
 * Pure filter-first, rank-second recommendation engine.
 * - Mandatory capability filtering happens strictly before ranking.
 * - Unverified or stale hospitals are NEVER marked confirmed ready.
 * - Straight-line distance is used only as a tie-breaker when road ETA is absent.
 * - Returns grouped advisory evidence; NEVER selects a destination.
 */
export function rankRecommendationCandidates(
  inputs: readonly RecommendationCandidateInput[],
): GroupedRecommendations {
  const eligibleItems: RankedRecommendationItem[] = [];
  const excluded: RankedRecommendationItem[] = [];

  for (const input of inputs) {
    const isEligible = input.missingMandatoryCodes.length === 0;

    if (!isEligible) {
      excluded.push({
        hospital: input.hospital,
        category: 'EXCLUDED',
        eligibilityStatus: 'EXCLUDED_MISSING_CAPABILITY',
        evidenceTier: null,
        rankPosition: null,
        mandatoryMatchedCount: input.mandatoryMatchedCodes.length,
        mandatoryTotalCount: input.mandatoryTotalCount,
        preferredMatchedCount: input.preferredMatchedCodes.length,
        missingMandatoryCodes: input.missingMandatoryCodes,
        missingMandatoryCapabilityIds: input.missingMandatoryCapabilityIds,
        straightLineDistanceMeters: input.straightLineDistanceMeters,
        roadDistanceMeters: input.routeEstimate?.roadDistanceMeters ?? null,
        roadDurationSeconds: input.routeEstimate?.roadDurationSeconds ?? null,
        routeProvider: input.routeEstimate?.routeProvider ?? null,
        isFallbackEstimate: input.routeEstimate?.isFallbackEstimate ?? false,
        routeEstimateId: input.routeEstimate?.id ?? null,
        latestVerificationId: input.latestVerification?.id ?? null,
        verificationFreshness: input.verificationFreshness,
        verificationResponseStatus: input.latestVerification?.responseStatus ?? null,
        inclusionOrExclusionReason: `Excluded: missing mandatory capability/capabilities (${input.missingMandatoryCodes.join(', ')}).`,
        requiresPhoneVerification: false,
      });
      continue;
    }

    const status = input.latestVerification?.responseStatus ?? null;
    const freshness = input.verificationFreshness;

    let category: EvidenceCategory;
    let evidenceTier: 1 | 2 | 3 | 4;
    let reason: string;
    let requiresPhoneVerification: boolean;

    if (freshness === 'FRESH' && status === 'CONFIRMED_READY') {
      category = 'VERIFIED_READY';
      evidenceTier = 1;
      reason = 'Eligible: mandatory capabilities listed and readiness FRESH + CONFIRMED_READY for this incident.';
      requiresPhoneVerification = false;
    } else if (freshness === 'FRESH' && status === 'CONDITIONALLY_READY') {
      category = 'CONDITIONALLY_READY';
      evidenceTier = 2;
      reason = 'Eligible: mandatory capabilities listed and readiness FRESH + CONDITIONALLY_READY (review caveats).';
      requiresPhoneVerification = false;
    } else if (freshness === 'FRESH' && status === 'NOT_READY') {
      category = 'NOT_READY';
      evidenceTier = 4;
      reason = 'Eligible by directory capability, but latest FRESH verification reported NOT_READY.';
      requiresPhoneVerification = true;
    } else {
      category = 'UNVERIFIED_OR_STALE';
      evidenceTier = 3;
      if (freshness === 'STALE') {
        reason = `Eligible by directory capability, but previous verification (${status ?? 'UNKNOWN'}) is STALE. Re-verify by phone.`;
      } else if (status === 'UNREACHABLE' || status === 'PENDING_CALLBACK') {
        reason = `Eligible by directory capability, but hospital is ${status}. Follow-up phone verification required.`;
      } else {
        reason = 'Eligible by directory capability, but NO incident-specific readiness verification recorded yet. Phone verification required.';
      }
      requiresPhoneVerification = true;
    }

    eligibleItems.push({
      hospital: input.hospital,
      category,
      eligibilityStatus: 'ELIGIBLE',
      evidenceTier,
      rankPosition: null,
      mandatoryMatchedCount: input.mandatoryMatchedCodes.length,
      mandatoryTotalCount: input.mandatoryTotalCount,
      preferredMatchedCount: input.preferredMatchedCodes.length,
      missingMandatoryCodes: [],
      missingMandatoryCapabilityIds: [],
      straightLineDistanceMeters: input.straightLineDistanceMeters,
      roadDistanceMeters: input.routeEstimate?.roadDistanceMeters ?? null,
      roadDurationSeconds: input.routeEstimate?.roadDurationSeconds ?? null,
      routeProvider: input.routeEstimate?.routeProvider ?? null,
      isFallbackEstimate: input.routeEstimate?.isFallbackEstimate ?? false,
      routeEstimateId: input.routeEstimate?.id ?? null,
      latestVerificationId: input.latestVerification?.id ?? null,
      verificationFreshness: freshness,
      verificationResponseStatus: status,
      inclusionOrExclusionReason: reason,
      requiresPhoneVerification,
    });
  }

  eligibleItems.sort((a, b) => {
    const tierDiff = (a.evidenceTier ?? 9) - (b.evidenceTier ?? 9);
    if (tierDiff !== 0) return tierDiff;

    const etaA = a.roadDurationSeconds ?? Number.POSITIVE_INFINITY;
    const etaB = b.roadDurationSeconds ?? Number.POSITIVE_INFINITY;
    if (etaA !== etaB) return etaA - etaB;

    if (a.preferredMatchedCount !== b.preferredMatchedCount) {
      return b.preferredMatchedCount - a.preferredMatchedCount;
    }

    if (a.straightLineDistanceMeters !== b.straightLineDistanceMeters) {
      return a.straightLineDistanceMeters - b.straightLineDistanceMeters;
    }

    return a.hospital.name.localeCompare(b.hospital.name);
  });

  eligibleItems.forEach((item, index) => {
    item.rankPosition = index + 1;
  });

  excluded.sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters);

  return {
    verifiedReady: eligibleItems.filter((i) => i.category === 'VERIFIED_READY'),
    conditionallyReady: eligibleItems.filter((i) => i.category === 'CONDITIONALLY_READY'),
    unverifiedOrStale: eligibleItems.filter((i) => i.category === 'UNVERIFIED_OR_STALE'),
    notReady: eligibleItems.filter((i) => i.category === 'NOT_READY'),
    excluded,
  };
}

export const runRecommendationsBodySchema = z.object({
  searchRadiusMeters: z.coerce.number().int().min(500).max(200_000).default(25_000),
  originType: z.enum(['INCIDENT_SCENE', 'AMBULANCE_CURRENT']).default('INCIDENT_SCENE'),
});

export type RunRecommendationsInput = z.infer<typeof runRecommendationsBodySchema>;
