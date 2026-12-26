'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import {
  getClientLocationFreshness,
  type AmbulanceWithLocation,
  type LocationFreshness,
} from '@/lib/gpsTypes';
import type { HospitalSummary, IncidentSummary } from '@/lib/services/contracts';

const OSM_TILE_URL =
  process.env.NEXT_PUBLIC_OSM_TILE_URL ?? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

const FRESHNESS_HEX: Record<LocationFreshness, string> = {
  FRESH: '#16a34a',
  STALE: '#ea580c',
  OFFLINE: '#dc2626',
  NO_SIGNAL: '#6b7280',
};

const SEVERITY_HEX: Record<IncidentSummary['severityLevel'], string> = {
  CRITICAL: '#dc2626',
  HIGH: '#ea580c',
  MODERATE: '#d97706',
  LOW: '#2563eb',
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createAmbulanceIcon(
  callSign: string,
  freshness: LocationFreshness,
  isSimulated: boolean,
  isAssignedToSelected: boolean,
) {
  const color = FRESHNESS_HEX[freshness];
  const simTag = isSimulated ? ' (SIM)' : '';
  const ring = isAssignedToSelected ? 'box-shadow:0 0 0 3px #1d4ed8,0 2px 6px rgba(0,0,0,0.4);' : 'box-shadow:0 1px 4px rgba(0,0,0,0.35);';
  return L.divIcon({
    className: 'rescuechain-ambulance-marker',
    html: `<div style="
      background:${color};
      color:#fff;
      padding:3px 8px;
      border-radius:999px;
      font-size:11px;
      font-weight:700;
      border:2px solid #fff;
      ${ring}
      white-space:nowrap;
      display:inline-flex;
      align-items:center;
      gap:4px;
    ">🚑 ${escapeHtml(callSign)}${simTag}</div>`,
    iconSize: [110, 26],
    iconAnchor: [55, 13],
  });
}

function createIncidentIcon(incident: IncidentSummary, isSelected: boolean) {
  const color = SEVERITY_HEX[incident.severityLevel];
  const size = isSelected ? 22 : 16;
  const ring = isSelected
    ? `box-shadow:0 0 0 5px ${color}44, 0 2px 8px rgba(0,0,0,0.45);`
    : 'box-shadow:0 1px 5px rgba(0,0,0,0.4);';
  return L.divIcon({
    className: 'rescuechain-incident-marker',
    html: `<div style="
      width:${size}px;
      height:${size}px;
      border-radius:999px;
      background:${color};
      border:3px solid #ffffff;
      ${ring}
    "></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createHospitalIcon(hospital: HospitalSummary, isSelectedDestination: boolean) {
  const bg = isSelectedDestination ? '#0f766e' : '#1e3a8a';
  const border = isSelectedDestination ? '#2dd4bf' : '#ffffff';
  const shadow = isSelectedDestination
    ? 'box-shadow:0 0 0 4px rgba(15,118,110,0.35),0 2px 6px rgba(0,0,0,0.35);'
    : 'box-shadow:0 1px 4px rgba(0,0,0,0.35);';
  return L.divIcon({
    className: 'rescuechain-hospital-marker',
    html: `<div style="
      width:24px;
      height:24px;
      border-radius:6px;
      background:${bg};
      color:#fff;
      font-weight:800;
      font-size:12px;
      display:flex;
      align-items:center;
      justify-content:center;
      border:2px solid ${border};
      ${shadow}
    ">H</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function createDraftPinIcon() {
  return L.divIcon({
    className: 'rescuechain-draft-pin',
    html: `<div style="
      width:22px;
      height:22px;
      border-radius:999px;
      background:#0284c7;
      border:3px solid #fff;
      box-shadow:0 0 0 5px rgba(2,132,199,0.35);
    "></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

export interface MapFocusTarget {
  latitude: number;
  longitude: number;
  zoom?: number;
  nonce: number;
}

export interface ControlRoomLeafletMapProps {
  ambulances: AmbulanceWithLocation[];
  incidents?: IncidentSummary[];
  hospitals?: HospitalSummary[];
  selectedIncidentId?: string | null;
  assignedAmbulanceId?: string | null;
  confirmedHospitalId?: string | null;
  pickLocationMode?: boolean;
  draftLocation?: { latitude: number; longitude: number } | null;
  focusTarget?: MapFocusTarget | null;
  showHospitals?: boolean;
  onSelectIncident?: (incidentId: string) => void;
  onPickLocation?: (coords: { latitude: number; longitude: number }) => void;
  height?: string;
}

export function ControlRoomLeafletMap({
  ambulances,
  incidents = [],
  hospitals = [],
  selectedIncidentId = null,
  assignedAmbulanceId = null,
  confirmedHospitalId = null,
  pickLocationMode = false,
  draftLocation = null,
  focusTarget = null,
  showHospitals = true,
  onSelectIncident,
  onPickLocation,
  height = '100%',
}: ControlRoomLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<{
    routes: L.LayerGroup;
    hospitals: L.LayerGroup;
    incidents: L.LayerGroup;
    ambulances: L.LayerGroup;
    draft: L.LayerGroup;
  } | null>(null);

  const pickModeRef = useRef(pickLocationMode);
  const onPickLocationRef = useRef(onPickLocation);
  const onSelectIncidentRef = useRef(onSelectIncident);

  useEffect(() => {
    pickModeRef.current = pickLocationMode;
    const container = containerRef.current;
    if (container) {
      container.style.cursor = pickLocationMode ? 'crosshair' : '';
    }
  }, [pickLocationMode]);

  useEffect(() => {
    onPickLocationRef.current = onPickLocation;
  }, [onPickLocation]);

  useEffect(() => {
    onSelectIncidentRef.current = onSelectIncident;
  }, [onSelectIncident]);

  // Initialize Leaflet map once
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
      zoomControl: true,
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    const layers = {
      routes: L.layerGroup().addTo(map),
      hospitals: L.layerGroup().addTo(map),
      incidents: L.layerGroup().addTo(map),
      ambulances: L.layerGroup().addTo(map),
      draft: L.layerGroup().addTo(map),
    };

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (pickModeRef.current && onPickLocationRef.current) {
        onPickLocationRef.current({
          latitude: Number(event.latlng.lat.toFixed(6)),
          longitude: Number(event.latlng.lng.toFixed(6)),
        });
      }
    });

    mapRef.current = map;
    layersRef.current = layers;

    // Keep map properly sized inside flex containers
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // Only pan/zoom when caller explicitly requests focus (never hijack on GPS ticks)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.setView([focusTarget.latitude, focusTarget.longitude], focusTarget.zoom ?? Math.max(map.getZoom(), 13), {
      animate: true,
    });
  }, [focusTarget]);

  // Render hospitals layer
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.hospitals.clearLayers();
    if (!showHospitals) return;

    for (const hospital of hospitals) {
      const isSelectedDest = hospital.id === confirmedHospitalId;
      const icon = createHospitalIcon(hospital, isSelectedDest);
      const simBadge = hospital.isSimulated
        ? '<span style="background:#fef3c7;color:#92400e;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;">SIM</span> '
        : '';

      L.marker([hospital.latitude, hospital.longitude], { icon })
        .bindPopup(
          `<div style="min-width:200px;font-size:12px;line-height:1.5;">
            <div style="font-weight:700;">${simBadge}${escapeHtml(hospital.name)}</div>
            <div style="color:#4b5563;">${escapeHtml(hospital.facilityType)} · Trauma: <strong>${escapeHtml(hospital.traumaLevel)}</strong></div>
            <div>Phone: ${escapeHtml(hospital.emergencyPhone)}</div>
            <div>24x7: ${hospital.is24x7 ? 'Yes' : 'No'}</div>
            <div style="margin-top:4px;padding:3px 6px;border-radius:4px;background:#fef3c7;color:#92400e;font-size:10px;font-weight:700;">
              DIRECTORY ONLY · NOT VERIFIED LIVE
            </div>
            ${isSelectedDest ? '<div style="margin-top:4px;color:#0f766e;font-weight:700;">✓ Confirmed Destination</div>' : ''}
          </div>`,
        )
        .addTo(layers.hospitals);
    }
  }, [hospitals, showHospitals, confirmedHospitalId]);

  // Render incidents layer
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.incidents.clearLayers();

    for (const inc of incidents) {
      const isSelected = inc.id === selectedIncidentId;
      const icon = createIncidentIcon(inc, isSelected);
      const simBadge = inc.isSimulated
        ? '<span style="background:#fef3c7;color:#92400e;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;">SIM</span> '
        : '';

      const marker = L.marker([inc.latitude, inc.longitude], {
        icon,
        zIndexOffset: isSelected ? 600 : 300,
      }).bindPopup(
        `<div style="min-width:200px;font-size:12px;line-height:1.5;">
          <div style="font-weight:700;">${simBadge}${escapeHtml(inc.incidentCode)}</div>
          <div>${escapeHtml(inc.incidentType.replace(/_/g, ' '))}</div>
          <div>Severity: <strong>${escapeHtml(inc.severityLevel)}</strong> · Status: <strong>${escapeHtml(inc.status)}</strong></div>
          <div>${escapeHtml(inc.addressSummary)}</div>
          <div>Coords: ${inc.latitude.toFixed(5)}, ${inc.longitude.toFixed(5)}</div>
          <div>Patients: ${inc.patientCount}</div>
        </div>`,
      );

      marker.on('click', () => {
        onSelectIncidentRef.current?.(inc.id);
      });

      marker.addTo(layers.incidents);
    }
  }, [incidents, selectedIncidentId]);

  // Render ambulances layer
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.ambulances.clearLayers();

    for (const amb of ambulances) {
      const loc = amb.currentLocation;
      if (!loc) continue;
      const { freshness, ageSeconds } = getClientLocationFreshness(loc.recordedAt);
      const isSim = loc.isSimulated || amb.isSimulated;
      const isAssigned = amb.id === assignedAmbulanceId;
      const icon = createAmbulanceIcon(amb.callSign, freshness, isSim, isAssigned);

      L.marker([loc.latitude, loc.longitude], {
        icon,
        zIndexOffset: isAssigned ? 500 : 200,
      })
        .bindPopup(
          `<div style="min-width:200px;font-size:12px;line-height:1.5;">
            <strong>${escapeHtml(amb.callSign)} (${escapeHtml(amb.ambulanceType)})</strong>
            ${isSim ? '<div style="color:#b45309;font-weight:700;">SIMULATED GPS DATA</div>' : '<div style="color:#15803d;font-weight:600;">LIVE DEVICE GPS</div>'}
            <div>Status: ${escapeHtml(amb.status)}</div>
            <div>Signal: <strong>${freshness}</strong>${ageSeconds !== null ? ` (${ageSeconds}s ago)` : ''}</div>
            <div>Source: ${escapeHtml(loc.source)}</div>
            <div>Coords: ${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}</div>
            <div>Speed: ${loc.speedKmh !== null ? `${loc.speedKmh} km/h` : 'N/A'} | Accuracy: ${loc.accuracyMeters !== null ? `${Math.round(loc.accuracyMeters)}m` : 'N/A'}</div>
            <div>Updated: ${new Date(loc.recordedAt).toLocaleTimeString()}</div>
          </div>`,
        )
        .addTo(layers.ambulances);
    }
  }, [ambulances, assignedAmbulanceId]);

  // Render straight-line operational corridor connectors (explicitly NOT road geometry)
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.routes.clearLayers();

    const selectedIncident = incidents.find((i) => i.id === selectedIncidentId);
    if (!selectedIncident) return;

    const assignedAmb = ambulances.find((a) => a.id === assignedAmbulanceId);
    if (assignedAmb?.currentLocation) {
      L.polyline(
        [
          [assignedAmb.currentLocation.latitude, assignedAmb.currentLocation.longitude],
          [selectedIncident.latitude, selectedIncident.longitude],
        ],
        {
          color: '#2563eb',
          weight: 3,
          dashArray: '8 8',
          opacity: 0.85,
        },
      )
        .bindTooltip('Ambulance → Accident (straight-line estimate, OSRM route not connected)')
        .addTo(layers.routes);
    }

    const destHospital = hospitals.find((h) => h.id === confirmedHospitalId);
    if (destHospital) {
      const origin: [number, number] = assignedAmb?.currentLocation
        ? [assignedAmb.currentLocation.latitude, assignedAmb.currentLocation.longitude]
        : [selectedIncident.latitude, selectedIncident.longitude];

      L.polyline(
        [origin, [destHospital.latitude, destHospital.longitude]],
        {
          color: '#0f766e',
          weight: 3,
          dashArray: '6 6',
          opacity: 0.9,
        },
      )
        .bindTooltip('Confirmed Hospital Route (straight-line estimate, OSRM route not connected)')
        .addTo(layers.routes);
    }
  }, [incidents, ambulances, hospitals, selectedIncidentId, assignedAmbulanceId, confirmedHospitalId]);

  // Render draft location pin when reporting an emergency
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.draft.clearLayers();

    if (draftLocation) {
      L.marker([draftLocation.latitude, draftLocation.longitude], {
        icon: createDraftPinIcon(),
        zIndexOffset: 700,
      })
        .bindTooltip('New emergency location', { permanent: true, direction: 'top', offset: [0, -14] })
        .addTo(layers.draft);
    }
  }, [draftLocation]);

  return (
    <div
      ref={containerRef}
      style={{ height, minHeight: '420px', width: '100%' }}
    />
  );
}

