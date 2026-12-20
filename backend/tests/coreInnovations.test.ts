import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { OsrmClient } from '../src/integrations/osrm.client';
import type { AuditService } from '../src/modules/audit/audit.service';
import type { HospitalsRepository } from '../src/modules/hospitals/hospitals.repository';
import type { HospitalSummary } from '../src/modules/hospitals/hospitals.types';
import type { IncidentsRepository } from '../src/modules/incidents/incidents.repository';
import {
  rankRecommendationCandidates,
  type RecommendationCandidateInput,
} from '../src/modules/recommendations/recommendations.types';
import type { ReferralsRepository } from '../src/modules/referrals/referrals.repository';
import { ReferralsService } from '../src/modules/referrals/referrals.service';
import {
  ALLOWED_REFERRAL_TRANSITIONS,
  ALLOWED_TRANSFER_TRANSITIONS,
  REFERRAL_STATUSES,
  TRANSFER_STATUSES,
  isReferralTransitionAllowed,
  isTransferTransitionAllowed,
  respondReferralBodySchema,
  selectDestinationBodySchema,
} from '../src/modules/referrals/referrals.types';
import type { VerificationsRepository } from '../src/modules/verifications/verifications.repository';
import { computeVerificationFreshness } from '../src/modules/verifications/verifications.types';

function makeHospital(id: string, code: string, name: string): HospitalSummary {
  return {
    id,
    code,
    name,
    facilityType: 'TERTIARY',
    addressLine: 'Demo Rd',
    city: 'Bengaluru',
    state: 'Karnataka',
    postalCode: '560001',
    latitude: 12.97,
    longitude: 77.59,
    emergencyPhone: '+91-80-0000-0000',
    switchboardPhone: null,
    traumaLevel: 'LEVEL_1',
    is24x7: true,
    isActive: true,
    isSimulated: true,
    directoryVerifiedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function makePool() {
  const client = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    release: vi.fn(),
  };
  return {
    pool: {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn().mockResolvedValue({ rows: [] }),
    } as unknown as Pool,
    client,
  };
}

describe('Referral & transfer status transition matrices (exhaustive)', () => {
  it('allows ONLY documented referral transitions and rejects all others', () => {
    for (const from of REFERRAL_STATUSES) {
      const allowed = new Set(ALLOWED_REFERRAL_TRANSITIONS[from]);
      for (const to of REFERRAL_STATUSES) {
        expect(isReferralTransitionAllowed(from, to)).toBe(allowed.has(to));
      }
    }

    // Key business-rule checks
    expect(isReferralTransitionAllowed('DRAFT', 'ACCEPTED')).toBe(false);
    expect(isReferralTransitionAllowed('SENT', 'SELECTED_AS_DESTINATION')).toBe(false);
    expect(isReferralTransitionAllowed('ACCEPTED', 'SELECTED_AS_DESTINATION')).toBe(true);
    expect(isReferralTransitionAllowed('REJECTED', 'ACCEPTED')).toBe(false);
    expect(isReferralTransitionAllowed('HANDOVER_COMPLETED', 'WITHDRAWN')).toBe(false);
  });

  it('allows ONLY documented transfer transitions and rejects all others', () => {
    for (const from of TRANSFER_STATUSES) {
      const allowed = new Set(ALLOWED_TRANSFER_TRANSITIONS[from]);
      for (const to of TRANSFER_STATUSES) {
        expect(isTransferTransitionAllowed(from, to)).toBe(allowed.has(to));
      }
    }

    expect(isTransferTransitionAllowed('PLANNED', 'COMPLETED')).toBe(false);
    expect(isTransferTransitionAllowed('COMPLETED', 'IN_TRANSIT')).toBe(false);
    expect(isTransferTransitionAllowed('ABORTED', 'IN_TRANSIT')).toBe(false);
  });

  it('validates rejectionReason and overrideJustification schemas', () => {
    expect(respondReferralBodySchema.safeParse({ response: 'REJECTED' }).success).toBe(false);
    expect(
      respondReferralBodySchema.safeParse({
        response: 'REJECTED',
        rejectionReason: 'ICU beds temporarily full',
      }).success,
    ).toBe(true);

    expect(
      selectDestinationBodySchema.safeParse({
        hospitalId: '11111111-1111-4111-8111-111111111111',
        rationale: 'Selected based on coordinator confirmation',
        overrideAcknowledged: true,
      }).success,
    ).toBe(false);
  });
});

describe('Verification freshness & OSRM client safety', () => {
  it('computes FRESH, STALE, and NONE relative to readiness TTL', () => {
    const now = Date.now();
    expect(computeVerificationFreshness(null, 15, now)).toBe('NONE');
    expect(computeVerificationFreshness(new Date(now - 5 * 60_000).toISOString(), 15, now)).toBe(
      'FRESH',
    );
    expect(computeVerificationFreshness(new Date(now - 20 * 60_000).toISOString(), 15, now)).toBe(
      'STALE',
    );
  });

  it('returns available=false and null ETAs (never fake straight-line ETA) when OSRM fails', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const client = new OsrmClient({ baseUrl: 'http://localhost:5000', timeoutMs: 1000 });

    const res = await client.getRoadMatrixFromOrigin(
      { latitude: 12.97, longitude: 77.59 },
      [{ latitude: 13.0, longitude: 77.6 }],
    );

    expect(res.available).toBe(false);
    expect(res.trafficAware).toBe(false);
    expect(res.entries[0]).toEqual({ distanceMeters: null, durationSeconds: null });
    fetchSpy.mockRestore();
  });
});

describe('Filter-first, rank-second recommendation engine', () => {
  it('separates verifiedReady, conditionallyReady, unverifiedOrStale, notReady, and excluded accurately', () => {
    const nowIso = new Date().toISOString();

    const makeCandidate = (
      overrides: Partial<RecommendationCandidateInput> & { id: string; code: string; name: string },
    ): RecommendationCandidateInput => ({
      hospital: makeHospital(overrides.id, overrides.code, overrides.name),
      straightLineDistanceMeters: overrides.straightLineDistanceMeters ?? 5000,
      listedCapabilityCodes: overrides.listedCapabilityCodes ?? ['CATH_LAB'],
      mandatoryMatchedCodes: overrides.mandatoryMatchedCodes ?? ['CATH_LAB'],
      mandatoryTotalCount: overrides.mandatoryTotalCount ?? 1,
      missingMandatoryCodes: overrides.missingMandatoryCodes ?? [],
      missingMandatoryCapabilityIds: overrides.missingMandatoryCapabilityIds ?? [],
      preferredMatchedCodes: overrides.preferredMatchedCodes ?? [],
      routeEstimate: overrides.routeEstimate ?? null,
      latestVerification: overrides.latestVerification ?? null,
      verificationFreshness: overrides.verificationFreshness ?? 'NONE',
    });

    const grouped = rankRecommendationCandidates([
      // Closest straight-line hospital, but MISSING mandatory CATH_LAB -> MUST be excluded!
      makeCandidate({
        id: 'h-basic',
        code: 'SIM-BASIC',
        name: 'Closest Basic Clinic',
        straightLineDistanceMeters: 1200,
        listedCapabilityCodes: [],
        mandatoryMatchedCodes: [],
        missingMandatoryCodes: ['CATH_LAB'],
        missingMandatoryCapabilityIds: ['cap-cath'],
      }),
      // Eligible, closer road ETA, but UNVERIFIED -> MUST stay in unverifiedOrStale!
      makeCandidate({
        id: 'h-unverified',
        code: 'SIM-UNVER',
        name: 'Unverified Cardiac',
        straightLineDistanceMeters: 3000,
        routeEstimate: {
          id: 'r-1',
          incidentId: 'inc-1',
          hospitalId: 'h-unverified',
          originType: 'INCIDENT_SCENE',
          straightLineDistanceMeters: 3000,
          roadDistanceMeters: 3800,
          roadDurationSeconds: 420,
          routeProvider: 'OSRM',
          isFallbackEstimate: false,
          trafficAware: false,
          calculatedAt: nowIso,
        },
        verificationFreshness: 'NONE',
      }),
      // Eligible, longer straight-line distance, but SHORTER road ETA + FRESH CONFIRMED_READY -> #1!
      makeCandidate({
        id: 'h-ready-fast',
        code: 'SIM-READY-FAST',
        name: 'Fast Road ETA Hospital',
        straightLineDistanceMeters: 6500,
        routeEstimate: {
          id: 'r-2',
          incidentId: 'inc-1',
          hospitalId: 'h-ready-fast',
          originType: 'INCIDENT_SCENE',
          straightLineDistanceMeters: 6500,
          roadDistanceMeters: 7200,
          roadDurationSeconds: 600,
          routeProvider: 'OSRM',
          isFallbackEstimate: false,
          trafficAware: false,
          calculatedAt: nowIso,
        },
        latestVerification: {
          id: 'v-1',
          incidentId: 'inc-1',
          hospitalId: 'h-ready-fast',
          verifiedBy: 'u-1',
          contactId: null,
          contactPersonName: null,
          contactPhoneUsed: null,
          sourceType: 'PHONE_VERIFICATION',
          isSimulated: false,
          responseStatus: 'CONFIRMED_READY',
          estimatedAcceptanceWindowMin: null,
          contactNotes: 'Cath lab ready',
          verifiedAt: nowIso,
          freshness: 'FRESH',
          checklist: [],
          createdAt: nowIso,
        },
        verificationFreshness: 'FRESH',
      }),
      // Eligible, shorter straight-line, but LONGER road ETA + FRESH CONFIRMED_READY -> #2!
      makeCandidate({
        id: 'h-ready-slow',
        code: 'SIM-READY-SLOW',
        name: 'Slow Road ETA Hospital',
        straightLineDistanceMeters: 4000,
        routeEstimate: {
          id: 'r-3',
          incidentId: 'inc-1',
          hospitalId: 'h-ready-slow',
          originType: 'INCIDENT_SCENE',
          straightLineDistanceMeters: 4000,
          roadDistanceMeters: 9500,
          roadDurationSeconds: 1100,
          routeProvider: 'OSRM',
          isFallbackEstimate: false,
          trafficAware: false,
          calculatedAt: nowIso,
        },
        latestVerification: {
          id: 'v-2',
          incidentId: 'inc-1',
          hospitalId: 'h-ready-slow',
          verifiedBy: 'u-1',
          contactId: null,
          contactPersonName: null,
          contactPhoneUsed: null,
          sourceType: 'PHONE_VERIFICATION',
          isSimulated: false,
          responseStatus: 'CONFIRMED_READY',
          estimatedAcceptanceWindowMin: null,
          contactNotes: 'Ready',
          verifiedAt: nowIso,
          freshness: 'FRESH',
          checklist: [],
          createdAt: nowIso,
        },
        verificationFreshness: 'FRESH',
      }),
      // Eligible, FRESH CONDITIONALLY_READY
      makeCandidate({
        id: 'h-cond',
        code: 'SIM-COND',
        name: 'Conditionally Ready',
        latestVerification: {
          id: 'v-3',
          incidentId: 'inc-1',
          hospitalId: 'h-cond',
          verifiedBy: 'u-1',
          contactId: null,
          contactPersonName: null,
          contactPhoneUsed: null,
          sourceType: 'PHONE_VERIFICATION',
          isSimulated: false,
          responseStatus: 'CONDITIONALLY_READY',
          estimatedAcceptanceWindowMin: 10,
          contactNotes: 'Bed freeing in 10 min',
          verifiedAt: nowIso,
          freshness: 'FRESH',
          checklist: [],
          createdAt: nowIso,
        },
        verificationFreshness: 'FRESH',
      }),
      // Eligible, STALE CONFIRMED_READY -> MUST drop to unverifiedOrStale!
      makeCandidate({
        id: 'h-stale',
        code: 'SIM-STALE',
        name: 'Stale Verification Hospital',
        latestVerification: {
          id: 'v-4',
          incidentId: 'inc-1',
          hospitalId: 'h-stale',
          verifiedBy: 'u-1',
          contactId: null,
          contactPersonName: null,
          contactPhoneUsed: null,
          sourceType: 'PHONE_VERIFICATION',
          isSimulated: false,
          responseStatus: 'CONFIRMED_READY',
          estimatedAcceptanceWindowMin: null,
          contactNotes: 'Old check',
          verifiedAt: new Date(Date.now() - 45 * 60_000).toISOString(),
          freshness: 'STALE',
          checklist: [],
          createdAt: nowIso,
        },
        verificationFreshness: 'STALE',
      }),
      // Eligible, FRESH NOT_READY
      makeCandidate({
        id: 'h-notready',
        code: 'SIM-NO',
        name: 'Full ICU Hospital',
        latestVerification: {
          id: 'v-5',
          incidentId: 'inc-1',
          hospitalId: 'h-notready',
          verifiedBy: 'u-1',
          contactId: null,
          contactPersonName: null,
          contactPhoneUsed: null,
          sourceType: 'PHONE_VERIFICATION',
          isSimulated: false,
          responseStatus: 'NOT_READY',
          estimatedAcceptanceWindowMin: null,
          contactNotes: 'Cath lab down',
          verifiedAt: nowIso,
          freshness: 'FRESH',
          checklist: [],
          createdAt: nowIso,
        },
        verificationFreshness: 'FRESH',
      }),
    ]);

    expect(grouped.excluded.map((e) => e.hospital.code)).toEqual(['SIM-BASIC']);
    expect(grouped.excluded[0]!.inclusionOrExclusionReason).toContain('CATH_LAB');

    // Road ETA wins over straight-line distance within Tier 1
    expect(grouped.verifiedReady.map((e) => e.hospital.code)).toEqual([
      'SIM-READY-FAST',
      'SIM-READY-SLOW',
    ]);
    expect(grouped.conditionallyReady.map((e) => e.hospital.code)).toEqual(['SIM-COND']);
    expect(grouped.unverifiedOrStale.map((e) => e.hospital.code).sort()).toEqual([
      'SIM-STALE',
      'SIM-UNVER',
    ]);
    expect(grouped.unverifiedOrStale.every((e) => e.requiresPhoneVerification)).toBe(true);
    expect(grouped.notReady.map((e) => e.hospital.code)).toEqual(['SIM-NO']);
  });
});

describe('ReferralsService acceptance vs destination selection invariants', () => {
  it('blocks HOSPITAL_REPRESENTATIVE from responding to another hospital referral', async () => {
    const { pool } = makePool();
    const referralsRepo = {
      findByIdForUpdate: vi.fn().mockResolvedValue({
        id: 'ref-1',
        incidentId: 'inc-1',
        hospitalId: 'hosp-B',
        status: 'SENT',
      }),
    } as unknown as ReferralsRepository;

    const service = new ReferralsService(
      pool,
      referralsRepo,
      {} as IncidentsRepository,
      {} as HospitalsRepository,
      {} as VerificationsRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.respondToReferral(
        'ref-1',
        { response: 'ACCEPTED' },
        { id: 'u-rep', roles: ['HOSPITAL_REPRESENTATIVE'] },
        'hosp-A',
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'RESOURCE_SCOPE_DENIED' });
  });

  it('requires overrideJustification when selecting a hospital without acceptance or fresh confirmation', async () => {
    const { pool, client } = makePool();
    const service = new ReferralsService(
      pool,
      {
        findAcceptedForIncidentHospital: vi.fn().mockResolvedValue(null),
      } as unknown as ReferralsRepository,
      {
        findByIdForUpdate: vi.fn().mockResolvedValue({ id: 'inc-1', status: 'COORDINATING_DESTINATION' }),
      } as unknown as IncidentsRepository,
      {
        findById: vi.fn().mockResolvedValue(makeHospital('hosp-1', 'H1', 'Test')),
      } as unknown as HospitalsRepository,
      {
        getLatestByHospitalForIncident: vi.fn().mockResolvedValue(new Map()),
      } as unknown as VerificationsRepository,
      { record: vi.fn() } as unknown as AuditService,
    );

    await expect(
      service.selectDestination(
        'inc-1',
        { hospitalId: 'hosp-1', rationale: 'Nearest hospital attempt' },
        { id: 'u-coord', roles: ['EMERGENCY_COORDINATOR'] },
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: 'OVERRIDE_JUSTIFICATION_REQUIRED' });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });
});
