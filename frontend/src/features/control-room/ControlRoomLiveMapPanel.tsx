'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Box, Button, Heading, HStack, Stack, Text } from '@chakra-ui/react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { apiClient, type ApiEnvelope } from '@/lib/apiClient';
import {
  getClientLocationFreshness,
  type AmbulanceLocationBroadcastEvent,
  type AmbulanceWithLocation,
} from '@/lib/gpsTypes';
import { getRescueChainSocket } from '@/lib/socketClient';

const DynamicLeafletMap = dynamic(
  () =>
    import('./ControlRoomLeafletMap').then((mod) => ({
      default: mod.ControlRoomLeafletMap,
    })),
  {
    ssr: false,
    loading: () => (
      <Box h="520px" display="flex" alignItems="center" justifyContent="center" bg="gray.100" borderRadius="md">
        <Text color="gray.600">Loading OpenStreetMap live view...</Text>
      </Box>
    ),
  },
);

type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'reconnecting';

export function ControlRoomLiveMapPanel() {
  const [ambulances, setAmbulances] = useState<AmbulanceWithLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [socketState, setSocketState] = useState<ConnectionState>('connecting');
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const fetchAmbulances = useCallback(async () => {
    try {
      const response = await apiClient.get<ApiEnvelope<AmbulanceWithLocation[]>>('/ambulances', {
        params: { page: 1, limit: 100 },
      });
      setAmbulances(response.data.data);
      setLastSyncAt(new Date().toISOString());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ambulance locations.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAmbulances();
  }, [fetchAmbulances]);

  useEffect(() => {
    const socket = getRescueChainSocket();

    const joinControlRoom = () => {
      socket.emit('room:join', { room: 'control-room' }, (ack: { ok: boolean; error?: string }) => {
        if (!ack?.ok) {
          setError(`Socket room authorization failed: ${ack?.error ?? 'FORBIDDEN'}`);
        }
      });
    };

    const handleConnect = () => {
      setSocketState('connected');
      joinControlRoom();
      // Re-fetch authoritative REST snapshot on every connect/reconnect to close missed-event gaps.
      void fetchAmbulances();
    };

    const handleDisconnect = () => {
      setSocketState('disconnected');
    };

    const handleConnectError = () => {
      setSocketState('reconnecting');
    };

    const handleLocationUpdated = (event: AmbulanceLocationBroadcastEvent) => {
      setAmbulances((prev) =>
        prev.map((amb) => {
          if (amb.id !== event.ambulanceId) return amb;

          // Reject out-of-order older packets so markers never jump backward.
          const currentMs = amb.currentLocation
            ? new Date(amb.currentLocation.recordedAt).getTime()
            : -1;
          const incomingMs = new Date(event.recordedAt).getTime();
          if (incomingMs < currentMs) {
            return amb;
          }

          const { freshness, ageSeconds } = getClientLocationFreshness(event.recordedAt);
          return {
            ...amb,
            currentLocation: {
              latitude: event.latitude,
              longitude: event.longitude,
              accuracyMeters: event.accuracyMeters,
              speedKmh: event.speedKmh,
              headingDegrees: event.headingDegrees,
              source: event.source,
              isSimulated: event.isSimulated,
              recordedAt: event.recordedAt,
              receivedAt: event.receivedAt,
              freshness,
              ageSeconds,
            },
          };
        }),
      );
      setLastSyncAt(new Date().toISOString());
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ambulance:location_updated', handleLocationUpdated);

    if (!socket.connected) {
      socket.connect();
    } else {
      handleConnect();
    }

    return () => {
      socket.emit('room:leave', { room: 'control-room' });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ambulance:location_updated', handleLocationUpdated);
    };
  }, [fetchAmbulances]);

  // Periodically refresh freshness indicators even when no new packet arrives
  useEffect(() => {
    const interval = window.setInterval(() => setTick((t) => t + 1), 5_000);
    return () => window.clearInterval(interval);
  }, []);

  void tick;

  const badgeColor =
    socketState === 'connected'
      ? 'green'
      : socketState === 'reconnecting' || socketState === 'connecting'
        ? 'orange'
        : 'red';

  return (
    <Stack spacing={4}>
      <HStack justify="space-between" wrap="wrap" gap={2}>
        <Box>
          <Heading size="md">Control Room — Live Ambulance Map</Heading>
          <Text fontSize="xs" color="gray.600">
            Map tiles: OpenStreetMap. Road ETA calculations (when used) rely on OSRM road-network
            distance/duration only and are <strong>not traffic-aware</strong>.
          </Text>
        </Box>
        <HStack spacing={2}>
          <Badge colorScheme={badgeColor} display="flex" alignItems="center" gap={1}>
            {socketState === 'connected' ? <Wifi size={12} /> : <WifiOff size={12} />}
            LIVE: {socketState.toUpperCase()}
          </Badge>
          <Button
            size="sm"
            leftIcon={<RefreshCw size={14} />}
            onClick={() => void fetchAmbulances()}
          >
            Sync
          </Button>
        </HStack>
      </HStack>

      {error && (
        <Box p={3} borderRadius="md" bg="red.50" borderWidth="1px" borderColor="red.200">
          <Text fontSize="sm" color="red.700">
            {error}
          </Text>
        </Box>
      )}

      {loading ? (
        <Box h="520px" display="flex" alignItems="center" justifyContent="center" bg="gray.50" borderRadius="md">
          <Text color="gray.600">Loading ambulances...</Text>
        </Box>
      ) : (
        <DynamicLeafletMap ambulances={ambulances} />
      )}

      <Text fontSize="xs" color="gray.500">
        {ambulances.length} ambulance(s) loaded
        {lastSyncAt ? ` · Last synced at ${new Date(lastSyncAt).toLocaleTimeString()}` : ''}
      </Text>
    </Stack>
  );
}
