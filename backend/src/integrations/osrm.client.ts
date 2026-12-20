export interface Coordinate {
  latitude: number;
  longitude: number;
}

export interface OsrmTableEntry {
  distanceMeters: number | null;
  durationSeconds: number | null;
}

export interface OsrmTableResult {
  available: boolean;
  /**
   * Explicitly records that OSRM returns road-network distance/duration ONLY —
   * never live traffic-aware ETA.
   */
  trafficAware: false;
  entries: OsrmTableEntry[];
  error?: string;
}

/**
 * Lightweight typed client for OSRM Table API.
 * Never fakes road ETAs from straight-line distance when OSRM is unreachable.
 */
export class OsrmClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: { baseUrl: string; timeoutMs?: number }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 5_000;
  }

  async getRoadMatrixFromOrigin(
    origin: Coordinate,
    destinations: readonly Coordinate[],
  ): Promise<OsrmTableResult> {
    if (destinations.length === 0) {
      return { available: true, trafficAware: false, entries: [] };
    }

    // OSRM coordinate order is longitude,latitude
    const coords = [origin, ...destinations]
      .map((c) => `${c.longitude},${c.latitude}`)
      .join(';');
    const destinationIndices = destinations.map((_d, idx) => idx + 1).join(';');
    const url = `${this.baseUrl}/table/v1/driving/${coords}?sources=0&destinations=${destinationIndices}&annotations=distance,duration`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        return {
          available: false,
          trafficAware: false,
          entries: destinations.map(() => ({ distanceMeters: null, durationSeconds: null })),
          error: `OSRM responded with HTTP ${response.status}`,
        };
      }

      const body = (await response.json()) as {
        code?: string;
        durations?: Array<Array<number | null>>;
        distances?: Array<Array<number | null>>;
      };

      if (body.code !== 'Ok' || !Array.isArray(body.durations) || !body.durations[0]) {
        return {
          available: false,
          trafficAware: false,
          entries: destinations.map(() => ({ distanceMeters: null, durationSeconds: null })),
          error: 'OSRM returned unexpected response format',
        };
      }

      const durationsRow = body.durations[0];
      const distancesRow = body.distances?.[0] ?? [];

      return {
        available: true,
        trafficAware: false,
        entries: destinations.map((_d, idx) => {
          const duration = durationsRow[idx];
          const distance = distancesRow[idx];
          return {
            durationSeconds:
              typeof duration === 'number' && Number.isFinite(duration)
                ? Math.round(duration)
                : null,
            distanceMeters:
              typeof distance === 'number' && Number.isFinite(distance)
                ? Math.round(distance * 100) / 100
                : null,
          };
        }),
      };
    } catch (error) {
      return {
        available: false,
        trafficAware: false,
        entries: destinations.map(() => ({ distanceMeters: null, durationSeconds: null })),
        error:
          error instanceof Error && error.name === 'AbortError'
            ? 'OSRM request timed out'
            : 'OSRM routing service unreachable',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
