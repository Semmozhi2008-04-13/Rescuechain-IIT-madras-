import type { Pool } from 'pg';
import { withTransaction } from '../../db/pool';
import { AppError } from '../../errors/AppError';
import type { AuditService } from '../audit/audit.service';
import type { ClinicalRequirementsRepository } from '../clinical-requirements/clinicalRequirements.repository';
import type { HospitalsRepository } from '../hospitals/hospitals.repository';
import { evaluateHospitalCapabilityMatch } from '../hospitals/hospitals.types';
import type { IncidentsRepository } from '../incidents/incidents.repository';
import type { RoutingService } from '../routing/routing.service';
import type { RequestActor } from '../users/users.service';
import type { VerificationsRepository } from '../verifications/verifications.repository';
import {
  DEFAULT_READINESS_TTL_MINUTES,
  computeVerificationFreshness,
} from '../verifications/verifications.types';
import {
  RECOMMENDATION_ALGORITHM_VERSION,
  RECOMMENDATION_DISCLAIMER,
  rankRecommendationCandidates,
  type GroupedRecommendations,
  type RecommendationCandidateInput,
  type RunRecommendationsInput,
} from './recommendations.types';

export interface RecommendationRunResult extends GroupedRecommendations {
  runId: string;
  incidentId: string;
  clinicalRequirementId: string | null;
  clinicalFilterApplied: boolean;
  searchRadiusMeters: number;
  readinessTtlMinutes: number;
  osrmAvailable: boolean;
  candidateCount: number;
  eligibleCount: number;
  verifiedReadyCount: number;
  warnings: string[];
  disclaimer: string;
  createdAt: string;
}

export class RecommendationsService {
  constructor(
    private readonly pool: Pool,
    private readonly incidentsRepo: IncidentsRepository,
    private readonly hospitalsRepo: HospitalsRepository,
    private readonly clinicalRepo: ClinicalRequirementsRepository,
    private readonly routingService: RoutingService,
    private readonly verificationsRepo: VerificationsRepository,
    private readonly auditService: AuditService,
  ) {}

  async generate(
    incidentId: string,
    input: RunRecommendationsInput,
    actor: RequestActor,
    readinessTtlMinutes = DEFAULT_READINESS_TTL_MINUTES,
  ): Promise<RecommendationRunResult> {
    const incident = await this.incidentsRepo.findById(incidentId);
    if (!incident) {
      throw AppError.notFound('Incident not found', 'INCIDENT_NOT_FOUND');
    }

    const warnings: string[] = [];
    const currentClinical = await this.clinicalRepo.findCurrent(incidentId);
    const mandatoryCaps = (currentClinical?.requiredCapabilities ?? []).filter(
      (c) => c.priority === 'MANDATORY',
    );
    const preferredCaps = (currentClinical?.requiredCapabilities ?? []).filter(
      (c) => c.priority === 'PREFERRED',
    );
    const mandatoryCodes = mandatoryCaps.map((c) => c.capabilityCode);
    const preferredCodes = preferredCaps.map((c) => c.capabilityCode);
    const codeToId = new Map(mandatoryCaps.map((c) => [c.capabilityCode, c.capabilityId]));

    if (!currentClinical) {
      warnings.push(
        'No clinical requirements submitted yet. Showing all nearby hospitals without mandatory capability filtering.',
      );
    }

    // Resolve routing & discovery origin (honor AMBULANCE_CURRENT when live GPS exists)
    let originLat = incident.latitude;
    let originLng = incident.longitude;
    let effectiveOriginType: 'INCIDENT_SCENE' | 'AMBULANCE_CURRENT' = 'INCIDENT_SCENE';
    let originAmbulanceId: string | undefined;

    if (input.originType === 'AMBULANCE_CURRENT') {
      const ambRes = await this.pool.query<{
        ambulance_id: string;
        latitude: number;
        longitude: number;
      }>(
        `
        SELECT
          aa.ambulance_id,
          ST_Y(acl.location::geometry) AS latitude,
          ST_X(acl.location::geometry) AS longitude
        FROM ambulance_assignments aa
        JOIN ambulance_current_locations acl ON acl.ambulance_id = aa.ambulance_id
        WHERE aa.incident_id = $1
          AND aa.is_primary = TRUE
          AND aa.status NOT IN ('COMPLETED', 'REASSIGNED', 'CANCELLED')
        LIMIT 1
        `,
        [incidentId],
      );
      const ambRow = ambRes.rows[0];
      if (ambRow && Number.isFinite(ambRow.latitude) && Number.isFinite(ambRow.longitude)) {
        originLat = ambRow.latitude;
        originLng = ambRow.longitude;
        effectiveOriginType = 'AMBULANCE_CURRENT';
        originAmbulanceId = ambRow.ambulance_id;
      } else {
        warnings.push(
          'No active ambulance GPS position found; fell back to INCIDENT_SCENE as the routing origin.',
        );
      }
    }

    // Step 1: Spatial discovery (PostGIS GIST-indexed ST_DWithin)
    const nearby = await this.hospitalsRepo.findNearbyWithCapabilities(
      originLat,
      originLng,
      input.searchRadiusMeters,
    );

    // Step 2: Mandatory capability filtering (before routing so we don't waste OSRM calls)
    const eligibleTargets = nearby
      .filter((row) =>
        evaluateHospitalCapabilityMatch(row.listedCapabilityCodes, mandatoryCodes, preferredCodes)
          .eligible,
      )
      .map((row) => ({
        hospitalId: row.hospital.id,
        latitude: row.hospital.latitude,
        longitude: row.hospital.longitude,
        straightLineDistanceMeters: row.straightLineDistanceMeters,
      }));

    // Step 3: Road ETA calculation via OSRM (non-traffic-aware; explicit fallback if down)
    const routing = await this.routingService.calculateAndPersistRoutes(
      incidentId,
      {
        latitude: originLat,
        longitude: originLng,
        type: effectiveOriginType,
        ...(originAmbulanceId ? { ambulanceId: originAmbulanceId } : {}),
      },
      eligibleTargets,
    );

    if (!routing.osrmAvailable) {
      warnings.push(
        `OSRM road routing unavailable (${routing.error ?? 'error'}). Straight-line distance is NOT shown as road ETA.`,
      );
    }

    // Step 4: Latest incident-specific readiness verifications
    const verificationsMap = await this.verificationsRepo.getLatestByHospitalForIncident(
      incidentId,
      readinessTtlMinutes,
    );

    // Step 5: Assemble evidence & run pure filter-first, rank-second engine
    const candidates: RecommendationCandidateInput[] = nearby.map((row) => {
      const match = evaluateHospitalCapabilityMatch(
        row.listedCapabilityCodes,
        mandatoryCodes,
        preferredCodes,
      );
      const latestVerification = verificationsMap.get(row.hospital.id) ?? null;
      const verificationFreshness = computeVerificationFreshness(
        latestVerification?.verifiedAt,
        readinessTtlMinutes,
      );

      return {
        hospital: row.hospital,
        straightLineDistanceMeters: row.straightLineDistanceMeters,
        listedCapabilityCodes: row.listedCapabilityCodes,
        mandatoryMatchedCodes: match.matchedMandatoryCodes,
        mandatoryTotalCount: mandatoryCodes.length,
        missingMandatoryCodes: match.missingMandatoryCodes,
        missingMandatoryCapabilityIds: match.missingMandatoryCodes
          .map((code) => codeToId.get(code))
          .filter((id): id is string => Boolean(id)),
        preferredMatchedCodes: match.matchedPreferredCodes,
        routeEstimate: routing.estimates.get(row.hospital.id) ?? null,
        latestVerification,
        verificationFreshness,
      };
    });

    const grouped = rankRecommendationCandidates(candidates);
    const allEligible = [
      ...grouped.verifiedReady,
      ...grouped.conditionallyReady,
      ...grouped.unverifiedOrStale,
      ...grouped.notReady,
    ];

    // Step 6: Persist immutable evidence snapshot (NEVER updates incidents.selected_hospital_id!)
    const { runId, createdAt } = await withTransaction(this.pool, async (client) => {
      const runInsert = await client.query<{ id: string; created_at: string }>(
        `
        INSERT INTO recommendation_runs (
          incident_id, clinical_requirement_id, search_radius_meters, origin_type,
          triggered_by, algorithm_version, readiness_ttl_minutes, osrm_available,
          candidate_count, eligible_count, verified_ready_count
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        RETURNING id, created_at::text
        `,
        [
          incidentId,
          currentClinical?.id ?? null,
          input.searchRadiusMeters,
          effectiveOriginType,
          actor.id,
          RECOMMENDATION_ALGORITHM_VERSION,
          readinessTtlMinutes,
          routing.osrmAvailable,
          nearby.length,
          allEligible.length,
          grouped.verifiedReady.length,
        ],
      );
      const run = runInsert.rows[0]!;

      for (const item of [...allEligible, ...grouped.excluded]) {
        await client.query(
          `
          INSERT INTO recommendation_items (
            recommendation_run_id, hospital_id, eligibility_status, evidence_tier,
            rank_position, mandatory_matched_count, mandatory_total_count,
            preferred_matched_count, missing_capability_ids, straight_line_distance_m,
            route_estimate_id, latest_verification_id, verification_freshness,
            verification_response_status, exclusion_reason, evidence_summary, disclaimer
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], $10, $11, $12, $13, $14, $15, $16::jsonb, $17
          )
          `,
          [
            run.id,
            item.hospital.id,
            item.eligibilityStatus,
            item.evidenceTier,
            item.rankPosition,
            item.mandatoryMatchedCount,
            item.mandatoryTotalCount,
            item.preferredMatchedCount,
            item.missingMandatoryCapabilityIds,
            item.straightLineDistanceMeters,
            item.routeEstimateId,
            item.latestVerificationId,
            item.verificationFreshness,
            item.verificationResponseStatus,
            item.eligibilityStatus === 'EXCLUDED_MISSING_CAPABILITY'
              ? item.inclusionOrExclusionReason
              : null,
            JSON.stringify({
              category: item.category,
              reason: item.inclusionOrExclusionReason,
              missingMandatoryCodes: item.missingMandatoryCodes,
              requiresPhoneVerification: item.requiresPhoneVerification,
              roadDurationSeconds: item.roadDurationSeconds,
              trafficAware: false,
            }),
            RECOMMENDATION_DISCLAIMER,
          ],
        );
      }

      await this.auditService.record(
        {
          requestId: actor.requestId,
          actorUserId: actor.id,
          actorRoles: actor.roles,
          action: 'RECOMMENDATION_RUN_CREATED',
          entityType: 'recommendation_run',
          entityId: run.id,
          outcome: 'SUCCESS',
          metadata: {
            incidentId,
            candidateCount: nearby.length,
            eligibleCount: allEligible.length,
            verifiedReadyCount: grouped.verifiedReady.length,
            osrmAvailable: routing.osrmAvailable,
          },
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
        },
        client,
      );

      return { runId: run.id, createdAt: run.created_at };
    });

    return {
      runId,
      incidentId,
      clinicalRequirementId: currentClinical?.id ?? null,
      clinicalFilterApplied: mandatoryCodes.length > 0,
      searchRadiusMeters: input.searchRadiusMeters,
      readinessTtlMinutes,
      osrmAvailable: routing.osrmAvailable,
      candidateCount: nearby.length,
      eligibleCount: allEligible.length,
      verifiedReadyCount: grouped.verifiedReady.length,
      warnings,
      disclaimer: RECOMMENDATION_DISCLAIMER,
      createdAt,
      ...grouped,
    };
  }

  async listRuns(incidentId: string) {
    const res = await this.pool.query(
      `
      SELECT
        id, incident_id, clinical_requirement_id, search_radius_meters, origin_type,
        algorithm_version, readiness_ttl_minutes, osrm_available, candidate_count,
        eligible_count, verified_ready_count, created_at::text
      FROM recommendation_runs
      WHERE incident_id = $1
      ORDER BY created_at DESC
      `,
      [incidentId],
    );
    return res.rows;
  }
}
