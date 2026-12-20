import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import type { Server as SocketIOServer } from 'socket.io';
import type { AmbulancesRepository } from '../src/modules/ambulances/ambulances.repository';
import { AmbulancesService } from '../src/modules/ambulances/ambulances.service';
import { recordGpsLocationBodySchema } from '../src/modules/ambulances/ambulances.schema';
import { computeLocationFreshness } from '../src/modules/ambulances/ambulances.types';
import type { AuditService } from '../src/modules/audit/audit.service';
import { emitAmbulanceLocationUpdated } from '../src/realtime/socketServer';

const AMB_ID = 'aaaa1111-1111-4111-8111-111111111111';
const INC_ID = 'bbbb2222-2222-4222-8222-222222222222';
const DRIVER_ACTOR = { id: 'u-driver', roles: ['AMBULANCE_DRIVER'] as ['AMBULANCE_DRIVER'] };

function makeMockPool() {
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

describe('GPS validation & freshness', () => {
  it('accepts valid coordinates and rejects out-of-range or future timestamps', () => {
    const nowIso = new Date().toISOString();

    expect(
      recordGpsLocationBodySchema.safeParse({
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 10,
        speedKmh: 45,
        headingDegrees: 180,
        source: 'BROWSER_GPS',
        recordedAt: nowIso,
      }).success,
    ).toBe(true);

    expect(
      recordGpsLocationBodySchema.safeParse({
        latitude: -95,
        longitude: 77.5946,
        source: 'BROWSER_GPS',
        recordedAt: nowIso,
      }).success,
    ).toBe(false);

    expect(
      recordGpsLocationBodySchema.safeParse({
        latitude: 12.9716,
        longitude: 181,
        source: 'BROWSER_GPS',
        recordedAt: nowIso,
      }).success,
    ).toBe(false);

    expect(
      recordGpsLocationBodySchema.safeParse({
        latitude: 12.9716,
        longitude: 77.5946,
        source: 'BROWSER_GPS',
        recordedAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      }).success,
    ).toBe(false);
  });

  it('computes FRESH, STALE, OFFLINE, and NO_SIGNAL accurately', () => {
    const now = Date.now();
    expect(computeLocationFreshness(null, now).freshness).toBe('NO_SIGNAL');
    expect(computeLocationFreshness(new Date(now - 10_000).toISOString(), now).freshness).toBe('FRESH');
    expect(computeLocationFreshness(new Date(now - 60_000).toISOString(), now).freshness).toBe('STALE');
    expect(computeLocationFreshness(new Date(now - 180_000).toISOString(), now).freshness).toBe('OFFLINE');
  });
});

describe('AmbulancesService GPS ingestion & broadcasting', () => {
  it('stores history + current location and broadcasts when packet is newer', async () => {
    const { pool, client } = makeMockPool();
    const recordedAt = new Date().toISOString();
    const broadcast = vi.fn();

    const repo = {
      findById: vi.fn().mockResolvedValue({
        id: AMB_ID,
        callSign: 'SIM-AMB-01',
        isActive: true,
      }),
      findActiveIncidentIdForAmbulance: vi.fn().mockResolvedValue(INC_ID),
      insertLocationHistory: vi.fn().mockResolvedValue({ id: 'hist-1' }),
      upsertCurrentLocationIfNewer: vi.fn().mockResolvedValue({
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 8,
        speedKmh: 38,
        headingDegrees: 90,
        source: 'BROWSER_GPS',
        isSimulated: false,
        recordedAt,
        receivedAt: recordedAt,
        freshness: 'FRESH',
        ageSeconds: 0,
      }),
    } as unknown as AmbulancesRepository;

    const service = new AmbulancesService(
      pool,
      repo,
      { record: vi.fn() } as unknown as AuditService,
      broadcast,
    );

    const res = await service.recordLocation(
      AMB_ID,
      { latitude: 12.9716, longitude: 77.5946, source: 'BROWSER_GPS', recordedAt },
      DRIVER_ACTOR,
    );

    expect(res.updatedCurrent).toBe(true);
    expect(res.historyRecordId).toBe('hist-1');
    expect(client.query).toHaveBeenCalledWith('COMMIT');
    expect(broadcast).toHaveBeenCalledWith(
      expect.objectContaining({ ambulanceId: AMB_ID, incidentId: INC_ID, callSign: 'SIM-AMB-01' }),
    );
  });

  it('persists out-of-order GPS packet to history WITHOUT moving current location or broadcasting', async () => {
    const { pool } = makeMockPool();
    const broadcast = vi.fn();
    const newerSnapshot = {
      latitude: 12.98,
      longitude: 77.6,
      accuracyMeters: 5,
      speedKmh: 40,
      headingDegrees: 10,
      source: 'BROWSER_GPS' as const,
      isSimulated: false,
      recordedAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
      freshness: 'FRESH' as const,
      ageSeconds: 0,
    };

    const repo = {
      findById: vi.fn().mockResolvedValue({ id: AMB_ID, callSign: 'SIM-AMB-01', isActive: true }),
      findActiveIncidentIdForAmbulance: vi.fn().mockResolvedValue(INC_ID),
      insertLocationHistory: vi.fn().mockResolvedValue({ id: 'hist-older' }),
      upsertCurrentLocationIfNewer: vi.fn().mockResolvedValue(null), // older timestamp rejected for live update
      getCurrentLocation: vi.fn().mockResolvedValue(newerSnapshot),
    } as unknown as AmbulancesRepository;

    const service = new AmbulancesService(
      pool,
      repo,
      { record: vi.fn() } as unknown as AuditService,
      broadcast,
    );

    const res = await service.recordLocation(
      AMB_ID,
      {
        latitude: 12.95,
        longitude: 77.55,
        source: 'BROWSER_GPS',
        recordedAt: new Date(Date.now() - 120_000).toISOString(),
      },
      DRIVER_ACTOR,
    );

    expect(res.updatedCurrent).toBe(false);
    expect(res.currentLocation?.latitude).toBe(12.98);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('broadcasts only to authorised Socket.IO rooms', () => {
    const emit = vi.fn();
    const to = vi.fn().mockReturnValue({ emit });
    const mockIo = { to } as unknown as SocketIOServer;

    emitAmbulanceLocationUpdated(mockIo, {
      ambulanceId: AMB_ID,
      callSign: 'SIM-AMB-01',
      incidentId: INC_ID,
      latitude: 12.97,
      longitude: 77.59,
      accuracyMeters: 5,
      speedKmh: 30,
      headingDegrees: 45,
      source: 'BROWSER_GPS',
      isSimulated: false,
      freshness: 'FRESH',
      recordedAt: new Date().toISOString(),
      receivedAt: new Date().toISOString(),
    });

    expect(to).toHaveBeenCalledWith([
      'control-room',
      'coordinators',
      `ambulance:${AMB_ID}`,
      `incident:${INC_ID}`,
    ]);
    expect(emit).toHaveBeenCalledWith('ambulance:location_updated', expect.any(Object));
  });
});
