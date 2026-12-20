'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { MapContainer, Marker, Popup, TileLayer } from 'react-leaflet';
import {
  getClientLocationFreshness,
  type AmbulanceWithLocation,
  type LocationFreshness,
} from '@/lib/gpsTypes';

const OSM_TILE_URL =
  process.env.NEXT_PUBLIC_OSM_TILE_URL ?? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

const FRESHNESS_HEX: Record<LocationFreshness, string> = {
  FRESH: '#16a34a',
  STALE: '#ea580c',
  OFFLINE: '#dc2626',
  NO_SIGNAL: '#6b7280',
};

function createAmbulanceMarkerIcon(callSign: string, freshness: LocationFreshness, isSimulated: boolean) {
  const color = FRESHNESS_HEX[freshness];
  const simTag = isSimulated ? ' (SIM)' : '';
  return L.divIcon({
    className: 'rescuechain-ambulance-marker',
    html: `<div style="
      background:${color};
      color:#fff;
      padding:3px 7px;
      border-radius:999px;
      font-size:11px;
      font-weight:700;
      border:2px solid #fff;
      box-shadow:0 1px 4px rgba(0,0,0,0.35);
      white-space:nowrap;
    ">${callSign}${simTag}</div>`,
    iconSize: [90, 26],
    iconAnchor: [45, 13],
  });
}

interface ControlRoomLeafletMapProps {
  ambulances: AmbulanceWithLocation[];
}

export function ControlRoomLeafletMap({ ambulances }: ControlRoomLeafletMapProps) {
  const positioned = ambulances.filter((amb) => amb.currentLocation !== null);

  const center: [number, number] =
    positioned.length > 0 && positioned[0].currentLocation
      ? [positioned[0].currentLocation.latitude, positioned[0].currentLocation.longitude]
      : [12.9716, 77.5946];

  return (
    <MapContainer
      center={center}
      zoom={12}
      style={{ height: '520px', width: '100%', borderRadius: '0.5rem' }}
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url={OSM_TILE_URL}
      />

      {positioned.map((amb) => {
        const loc = amb.currentLocation!;
        const { freshness, ageSeconds } = getClientLocationFreshness(loc.recordedAt);
        const icon = createAmbulanceMarkerIcon(amb.callSign, freshness, loc.isSimulated || amb.isSimulated);

        return (
          <Marker key={amb.id} position={[loc.latitude, loc.longitude]} icon={icon}>
            <Popup>
              <div style={{ minWidth: '190px', fontSize: '12px', lineHeight: 1.5 }}>
                <strong>
                  {amb.callSign} ({amb.ambulanceType})
                </strong>
                {(loc.isSimulated || amb.isSimulated) && (
                  <div style={{ color: '#b45309', fontWeight: 700 }}>SIMULATED GPS DATA</div>
                )}
                <div>Status: {amb.status}</div>
                <div>
                  Signal: <strong>{freshness}</strong>
                  {ageSeconds !== null ? ` (${ageSeconds}s ago)` : ''}
                </div>
                <div>Source: {loc.source}</div>
                <div>
                  Coords: {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)}
                </div>
                <div>
                  Speed: {loc.speedKmh !== null ? `${loc.speedKmh} km/h` : 'N/A'} | Accuracy:{' '}
                  {loc.accuracyMeters !== null ? `${Math.round(loc.accuracyMeters)}m` : 'N/A'}
                </div>
                <div>Updated: {new Date(loc.recordedAt).toLocaleTimeString()}</div>
              </div>
            </Popup>
          </Marker>
        );
      })}
    </MapContainer>
  );
}
