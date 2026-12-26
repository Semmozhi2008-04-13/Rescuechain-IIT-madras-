'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Box, Button, Heading, HStack, Stack, Text } from '@chakra-ui/react';
import { Navigation, Wifi, WifiOff } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { getClientLocationFreshness, type LocationFreshness } from '@/lib/gpsTypes';

interface PendingGpsPayload {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  speedKmh: number | null;
  headingDegrees: number | null;
  source: 'BROWSER_GPS';
  recordedAt: string;
}

interface AmbulanceGpsTrackerProps {
  ambulanceId: string;
  callSign: string;
  autoStart?: boolean;
  onLocationUpdate?: (coords: {
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    recordedAt: string;
  }) => void;
}

function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

const FRESHNESS_COLOR: Record<LocationFreshness, string> = {
  FRESH: 'green',
  STALE: 'orange',
  OFFLINE: 'red',
  NO_SIGNAL: 'gray',
};

export function AmbulanceGpsTracker({
  ambulanceId,
  callSign,
  autoStart = false,
  onLocationUpdate,
}: AmbulanceGpsTrackerProps) {
  const watchIdRef = useRef<number | null>(null);
  const lastSentMsRef = useRef<number>(0);
  const pendingPayloadRef = useRef<PendingGpsPayload | null>(null);
  const autoStartedRef = useRef(false);
  const onLocationUpdateRef = useRef(onLocationUpdate);

  useEffect(() => {
    onLocationUpdateRef.current = onLocationUpdate;
  }, [onLocationUpdate]);

  const [isTracking, setIsTracking] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [statusMessage, setStatusMessage] = useState('GPS tracking is stopped.');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<PendingGpsPayload | null>(null);
  const [freshnessTick, setFreshnessTick] = useState(0);

  const sendLocation = useCallback(
    async (payload: PendingGpsPayload) => {
      if (!navigator.onLine) {
        pendingPayloadRef.current = payload;
        setIsOnline(false);
        setStatusMessage('Offline — latest coordinate queued for retry on reconnect.');
        return;
      }

      try {
        await apiClient.post(`/ambulances/${ambulanceId}/locations`, payload);
        pendingPayloadRef.current = null;
        setLastSent(payload);
        setErrorMessage(null);
        setStatusMessage('Live Browser GPS transmitted.');
        onLocationUpdateRef.current?.({
          latitude: payload.latitude,
          longitude: payload.longitude,
          accuracyMeters: payload.accuracyMeters,
          recordedAt: payload.recordedAt,
        });
      } catch (error) {
        pendingPayloadRef.current = payload;
        const message =
          error instanceof Error ? error.message : 'Failed to transmit GPS update';
        setErrorMessage(message);
        setStatusMessage('Transmission failed — will retry automatically.');
      }
    },
    [ambulanceId],
  );

  // Flush queued GPS update automatically on browser reconnect
  useEffect(() => {
    setIsOnline(navigator.onLine);

    const handleOnline = () => {
      setIsOnline(true);
      if (pendingPayloadRef.current) {
        setStatusMessage('Reconnected — flushing queued GPS update...');
        void sendLocation(pendingPayloadRef.current);
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      setStatusMessage('Network disconnected — GPS updates will queue locally.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [sendLocation]);

  // Periodically refresh computed freshness badge
  useEffect(() => {
    const timer = window.setInterval(() => setFreshnessTick((t) => t + 1), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTracking(false);
    setStatusMessage('GPS tracking stopped.');
  }, []);

  const startTracking = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage('Browser Geolocation API is not supported on this device.');
      return;
    }

    setErrorMessage(null);
    setIsTracking(true);
    setStatusMessage('Acquiring Browser GPS fix...');

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy, speed, heading } = position.coords;

        if (!isValidCoordinates(latitude, longitude)) {
          setErrorMessage('Received invalid GPS coordinates from browser.');
          return;
        }

        // Throttle to at most 1 update every 5 seconds to avoid unnecessary API load
        const nowMs = Date.now();
        if (nowMs - lastSentMsRef.current < 5_000) {
          return;
        }
        lastSentMsRef.current = nowMs;

        const payload: PendingGpsPayload = {
          latitude,
          longitude,
          accuracyMeters: accuracy !== null && Number.isFinite(accuracy) ? accuracy : null,
          speedKmh:
            speed !== null && Number.isFinite(speed) && speed >= 0
              ? Math.round(speed * 3.6 * 10) / 10
              : null,
          headingDegrees:
            heading !== null && Number.isFinite(heading) && heading >= 0 && heading < 360
              ? heading
              : null,
          source: 'BROWSER_GPS',
          recordedAt: new Date(position.timestamp).toISOString(),
        };

        void sendLocation(payload);
      },
      (geoError) => {
        setErrorMessage(geoError.message || 'Unable to acquire GPS location.');
        setStatusMessage('GPS permission or signal error.');
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5_000,
        timeout: 15_000,
      },
    );
  }, [sendLocation]);

  useEffect(() => {
    if (autoStart && !autoStartedRef.current) {
      autoStartedRef.current = true;
      startTracking();
    }
    return stopTracking;
  }, [autoStart, startTracking, stopTracking]);

  void freshnessTick;
  const { freshness, ageSeconds } = getClientLocationFreshness(lastSent?.recordedAt);

  return (
    <Box borderWidth="1px" borderRadius="lg" p={5} bg="white" shadow="sm">
      <Stack spacing={4}>
        <HStack justify="space-between" wrap="wrap" gap={2}>
          <HStack spacing={2}>
            <Navigation size={18} />
            <Heading size="sm">Ambulance GPS Tracker — {callSign}</Heading>
          </HStack>
          <HStack spacing={2}>
            <Badge colorScheme={isOnline ? 'green' : 'red'} display="flex" alignItems="center" gap={1}>
              {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
              {isOnline ? 'ONLINE' : 'OFFLINE'}
            </Badge>
            <Badge colorScheme={FRESHNESS_COLOR[freshness]}>
              {freshness}
              {ageSeconds !== null ? ` (${ageSeconds}s)` : ''}
            </Badge>
          </HStack>
        </HStack>

        <Text fontSize="sm" color="gray.600">
          Source: <strong>BROWSER_GPS</strong> — uses your device Browser Geolocation API.
          {statusMessage ? ` ${statusMessage}` : ''}
        </Text>

        {errorMessage && (
          <Box p={3} borderRadius="md" bg="red.50" borderWidth="1px" borderColor="red.200">
            <Text fontSize="sm" color="red.700">
              {errorMessage}
            </Text>
          </Box>
        )}

        {lastSent && (
          <Box p={3} borderRadius="md" bg="gray.50" fontSize="sm">
            <Text>
              <strong>Coordinates:</strong> {lastSent.latitude.toFixed(6)}, {lastSent.longitude.toFixed(6)}
            </Text>
            <Text>
              <strong>Accuracy:</strong>{' '}
              {lastSent.accuracyMeters !== null ? `${Math.round(lastSent.accuracyMeters)} m` : 'N/A'} |{' '}
              <strong>Speed:</strong> {lastSent.speedKmh !== null ? `${lastSent.speedKmh} km/h` : 'N/A'}
            </Text>
            <Text>
              <strong>Captured:</strong> {new Date(lastSent.recordedAt).toLocaleTimeString()}
            </Text>
          </Box>
        )}

        <HStack spacing={3}>
          {!isTracking ? (
            <Button colorScheme="blue" onClick={startTracking}>
              Start Live GPS Tracking
            </Button>
          ) : (
            <Button colorScheme="red" variant="outline" onClick={stopTracking}>
              Stop Tracking
            </Button>
          )}
        </HStack>
      </Stack>
    </Box>
  );
}
