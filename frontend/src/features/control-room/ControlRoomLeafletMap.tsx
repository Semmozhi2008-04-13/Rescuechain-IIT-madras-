'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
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

function createAmbulanceMarkerIcon(
  callSign: string,
  freshness: LocationFreshness,
  isSimulated: boolean,
) {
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

function buildPopupHtml(amb: AmbulanceWithLocation, freshness: LocationFreshness, ageSeconds: number | null) {
  const loc = amb.currentLocation!;
  const isSim = loc.isSimulated || amb.isSimulated;
  return `
    <div style="min-width:190px;font-size:12px;line-height:1.5;">
      <strong>${amb.callSign} (${amb.ambulanceType})</strong>
      ${isSim ? '<div style="color:#b45309;font-weight:700;">SIMULATED GPS DATA</div>' : ''}
      <div>Status: ${amb.status}</div>
      <div>
        Signal: <strong>${freshness}</strong>${ageSeconds !== null ? ` (${ageSeconds}s ago)` : ''}
      </div>
      <div>Source: ${loc.source}</div>
      <div>Coords: ${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}</div>
      <div>
        Speed: ${loc.speedKmh !== null ? `${loc.speedKmh} km/h` : 'N/A'} |
        Accuracy: ${loc.accuracyMeters !== null ? `${Math.round(loc.accuracyMeters)}m` : 'N/A'}
      </div>
      <div>Updated: ${new Date(loc.recordedAt).toLocaleTimeString()}</div>
    </div>
  `;
}

interface ControlRoomLeafletMapProps {
  ambulances: AmbulanceWithLocation[];
}

export function ControlRoomLeafletMap({ ambulances }: ControlRoomLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Guard against React 18 StrictMode / Fast Refresh leftover Leaflet ID on the DOM node.
    if ((container as HTMLDivElement & { _leaflet_id?: number })._leaflet_id) {
      delete (container as HTMLDivElement & { _leaflet_id?: number })._leaflet_id;
    }

    const map = L.map(container, {
      center: [12.9716, 77.5946],
      zoom: 12,
      scrollWheelZoom: true,
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    return () => {
      markersLayer.clearLayers();
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const markersLayer = markersLayerRef.current;
    if (!map || !markersLayer) return;

    markersLayer.clearLayers();

    const positioned = ambulances.filter((amb) => amb.currentLocation !== null);
    if (positioned.length > 0 && positioned[0].currentLocation) {
      map.setView(
        [positioned[0].currentLocation.latitude, positioned[0].currentLocation.longitude],
        map.getZoom(),
      );
    }

    for (const amb of positioned) {
      const loc = amb.currentLocation!;
      const { freshness, ageSeconds } = getClientLocationFreshness(loc.recordedAt);
      const icon = createAmbulanceMarkerIcon(
        amb.callSign,
        freshness,
        loc.isSimulated || amb.isSimulated,
      );

      L.marker([loc.latitude, loc.longitude], { icon })
        .bindPopup(buildPopupHtml(amb, freshness, ageSeconds))
        .addTo(markersLayer);
    }
  }, [ambulances]);

  return (
    <div
      ref={containerRef}
      style={{ height: '520px', width: '100%', borderRadius: '0.5rem' }}
    />
  );
}
