export interface OsmHospitalResult {
  osmId: string;
  osmType: 'node' | 'way' | 'relation';
  name: string;
  latitude: number;
  longitude: number;
  address: string;
  phone: string | null;
  website: string | null;
  healthcareType: string | null;
  emergencyTag: string | null;
  specialties: string[];
  openingHours: string | null;
  straightLineDistanceMeters: number;
  dataSource: 'OPENSTREETMAP_OVERPASS';
  liveReadinessStatus: 'UNKNOWN';
  requiresPhoneVerification: true;
  disclaimer: string;
}

export interface OverpassSearchResult {
  available: boolean;
  cached: boolean;
  radiusMeters: number;
  attribution: string;
  disclaimer: string;
  hospitals: OsmHospitalResult[];
  error?: string;
}

const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const MIN_REQUEST_INTERVAL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 10_000;

const OSM_ATTRIBUTION = '© OpenStreetMap contributors (via Overpass API)';
const OSM_DISCLAIMER =
  'OpenStreetMap does not provide live ICU bed availability, doctor availability, or emergency acceptance status. Always confirm by phone.';

interface CacheEntry {
  expiresAt: number;
  result: OverpassSearchResult;
}

const cache = new Map<string, CacheEntry>();
let lastUpstreamRequestAt = 0;

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatAddress(tags: Record<string, string>): string {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'],
    tags['addr:city'],
    tags['addr:state'],
    tags['addr:postcode'],
  ].filter((part): part is string => Boolean(part && part.trim().length > 0));
  if (parts.length > 0) return parts.join(', ');
  if (tags['addr:full']) return tags['addr:full'];
  return 'Not available';
}

function parseSpecialties(tags: Record<string, string>): string[] {
  const raw = tags['healthcare:speciality'] ?? tags['speciality'] ?? '';
  if (!raw.trim()) return [];
  return raw
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function cacheKey(lat: number, lng: number, radiusMeters: number): string {
  // Round to ~1 km grid cell so nearby searches reuse cache responsibly.
  return `${lat.toFixed(2)}:${lng.toFixed(2)}:${radiusMeters}`;
}

export async function fetchNearbyOsmHospitals(options: {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  overpassUrl?: string;
}): Promise<OverpassSearchResult> {
  const { latitude, longitude } = options;
  const radiusMeters = Math.min(Math.max(Math.round(options.radiusMeters ?? 10_000), 500), 50_000);
  const endpoint = options.overpassUrl ?? process.env.OVERPASS_BASE_URL ?? DEFAULT_OVERPASS_URL;

  const key = cacheKey(latitude, longitude, radiusMeters);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, cached: true };
  }

  // Throttle live upstream requests to respect public Overpass usage policy.
  const now = Date.now();
  const elapsed = now - lastUpstreamRequestAt;
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    return {
      available: false,
      cached: false,
      radiusMeters,
      attribution: OSM_ATTRIBUTION,
      disclaimer: OSM_DISCLAIMER,
      hospitals: [],
      error: 'Overpass request throttled. Please wait a second and try again.',
    };
  }
  lastUpstreamRequestAt = now;

  const query = `
    [out:json][timeout:10];
    (
      nwr["amenity"="hospital"](around:${radiusMeters},${latitude},${longitude});
      nwr["healthcare"="hospital"](around:${radiusMeters},${latitude},${longitude});
    );
    out center 40;
  `.trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': 'RescueChain-Prototype/1.0',
        Accept: 'application/json',
      },
      body: new URLSearchParams({ data: query }).toString(),
    });

    if (!response.ok) {
      return {
        available: false,
        cached: false,
        radiusMeters,
        attribution: OSM_ATTRIBUTION,
        disclaimer: OSM_DISCLAIMER,
        hospitals: [],
        error: `Overpass API responded with HTTP ${response.status}`,
      };
    }

    const body = (await response.json()) as {
      elements?: Array<{
        type: 'node' | 'way' | 'relation';
        id: number;
        lat?: number;
        lon?: number;
        center?: { lat: number; lon: number };
        tags?: Record<string, string>;
      }>;
    };

    const elements = Array.isArray(body.elements) ? body.elements : [];
    const seen = new Set<string>();
    const hospitals: OsmHospitalResult[] = [];

    for (const el of elements) {
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (typeof lat !== 'number' || typeof lon !== 'number') continue;

      const tags = el.tags ?? {};
      const name = tags.name?.trim();
      if (!name) continue;

      const dedupeKey = `${name.toLowerCase()}:${lat.toFixed(3)}:${lon.toFixed(3)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const phone = tags.phone ?? tags['contact:phone'] ?? tags['emergency:phone'] ?? null;
      const website = tags.website ?? tags['contact:website'] ?? null;

      hospitals.push({
        osmId: `${el.type}/${el.id}`,
        osmType: el.type,
        name,
        latitude: lat,
        longitude: lon,
        address: formatAddress(tags),
        phone: phone ? phone.trim() : null,
        website: website ? website.trim() : null,
        healthcareType: tags.healthcare ?? tags.amenity ?? null,
        emergencyTag: tags.emergency ?? null,
        specialties: parseSpecialties(tags),
        openingHours: tags.opening_hours ?? null,
        straightLineDistanceMeters: haversineMeters(latitude, longitude, lat, lon),
        dataSource: 'OPENSTREETMAP_OVERPASS',
        liveReadinessStatus: 'UNKNOWN',
        requiresPhoneVerification: true,
        disclaimer: OSM_DISCLAIMER,
      });
    }

    hospitals.sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters);

    const result: OverpassSearchResult = {
      available: true,
      cached: false,
      radiusMeters,
      attribution: OSM_ATTRIBUTION,
      disclaimer: OSM_DISCLAIMER,
      hospitals,
    };

    cache.set(key, { expiresAt: Date.now() + DEFAULT_CACHE_TTL_MS, result });
    return result;
  } catch (error) {
    return {
      available: false,
      cached: false,
      radiusMeters,
      attribution: OSM_ATTRIBUTION,
      disclaimer: OSM_DISCLAIMER,
      hospitals: [],
      error:
        error instanceof Error && error.name === 'AbortError'
          ? 'Overpass API request timed out.'
          : 'Overpass API is currently unreachable.',
    };
  } finally {
    clearTimeout(timer);
  }
}
