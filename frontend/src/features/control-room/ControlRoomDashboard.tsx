'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  Flex,
  FormControl,
  FormErrorMessage,
  FormLabel,
  Grid,
  Heading,
  HStack,
  Icon,
  Input,
  Select,
  Stack,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Text,
  Textarea,
} from '@chakra-ui/react';
import {
  Bell,
  Building2,
  Crosshair,
  MapPin,
  Plus,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SimulatedTag,
  StatusBadge,
} from '@/components/StateViews';
import type { MapFocusTarget } from '@/features/control-room/ControlRoomLeafletMap';
import {
  getClientLocationFreshness,
  type AmbulanceLocationBroadcastEvent,
  type AmbulanceWithLocation,
} from '@/lib/gpsTypes';
import {
  ambulancesService,
  hospitalsService,
  incidentsService,
  referralsService,
} from '@/lib/services/apiServices';
import {
  extractApiErrorMessage,
  type ClinicalRequirementRecord,
  type HospitalSummary,
  type IncidentDetail,
  type IncidentSummary,
  type RankedRecommendationItem,
  type RecommendationRunResult,
  type ReferralRecord,
} from '@/lib/services/contracts';
import { getRescueChainSocket } from '@/lib/socketClient';

const ControlRoomLeafletMap = dynamic(
  () =>
    import('@/features/control-room/ControlRoomLeafletMap').then(
      (mod) => mod.ControlRoomLeafletMap,
    ),
  { ssr: false },
);

type SocketState = 'connecting' | 'connected' | 'disconnected' | 'error';

const createIncidentSchema = z.object({
  incidentType: z.string().trim().min(2, 'Incident type is required').max(80),
  severityLevel: z.enum(['CRITICAL', 'HIGH', 'MODERATE', 'LOW']),
  latitude: z.coerce.number().min(-90, 'Must be -90 to 90').max(90, 'Must be -90 to 90'),
  longitude: z.coerce.number().min(-180, 'Must be -180 to 180').max(180, 'Must be -180 to 180'),
  addressSummary: z.string().trim().min(3, 'Location address is required').max(255),
  landmark: z.string().trim().max(150).optional(),
  callerSummary: z.string().trim().max(500).optional(),
  patientCount: z.coerce.number().int().min(1).max(500),
  patientAgeGroup: z.enum(['', 'NEONATE', 'INFANT', 'CHILD', 'ADULT', 'ELDERLY', 'UNKNOWN']).optional(),
  patientSexCode: z.enum(['', 'MALE', 'FEMALE', 'OTHER', 'UNKNOWN']).optional(),
  isSimulated: z.boolean().default(true),
});

type CreateIncidentFormValues = z.infer<typeof createIncidentSchema>;

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined) return 'N/A';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Unavailable';
  const mins = Math.max(1, Math.round(seconds / 60));
  return `${mins} min`;
}

function RecommendationGroup({
  title,
  colorScheme,
  items,
}: {
  title: string;
  colorScheme: string;
  items: RankedRecommendationItem[];
}) {
  if (items.length === 0) return null;
  return (
    <Box>
      <HStack justify="space-between" mb={1.5}>
        <Text fontSize="xs" fontWeight="bold" textTransform="uppercase" color={`${colorScheme}.700`}>
          {title}
        </Text>
        <Badge colorScheme={colorScheme} fontSize="0.65rem">
          {items.length}
        </Badge>
      </HStack>
      <Stack spacing={2}>
        {items.map((item) => (
          <Box
            key={item.hospital.id}
            p={2.5}
            borderRadius="md"
            borderWidth="1px"
            borderColor="gray.200"
            bg="white"
          >
            <HStack justify="space-between" align="start" spacing={2}>
              <Box>
                <HStack spacing={1} wrap="wrap">
                  <Text fontSize="xs" fontWeight="bold" color="gray.900">
                    {item.rankPosition !== null ? `#${item.rankPosition} ` : ''}
                    {item.hospital.name}
                  </Text>
                  <SimulatedTag isSimulated={item.hospital.isSimulated} />
                </HStack>
                <Text fontSize="xs" color="gray.500">
                  Trauma: {item.hospital.traumaLevel} · Directory cap: {item.mandatoryMatchedCount}/{item.mandatoryTotalCount}
                </Text>
              </Box>
              <Badge
                colorScheme={
                  item.verificationFreshness === 'FRESH'
                    ? 'green'
                    : item.verificationFreshness === 'STALE'
                      ? 'orange'
                      : 'gray'
                }
                fontSize="0.6rem"
              >
                {item.verificationFreshness === 'NONE'
                  ? 'UNVERIFIED'
                  : `${item.verificationFreshness}`}
              </Badge>
            </HStack>
            <HStack spacing={3} mt={1.5} fontSize="xs" color="gray.600" wrap="wrap">
              <span>Straight-line: {formatDistance(item.straightLineDistanceMeters)}</span>
              <span>
                Road ETA:{' '}
                {item.roadDurationSeconds !== null
                  ? `${formatDuration(item.roadDurationSeconds)} (no traffic)`
                  : 'OSRM unavailable'}
              </span>
            </HStack>
            <Text fontSize="0.7rem" color="gray.500" mt={1}>
              {item.inclusionOrExclusionReason}
            </Text>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

export function ControlRoomDashboard() {
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [ambulances, setAmbulances] = useState<AmbulanceWithLocation[]>([]);
  const [availableAmbulances, setAvailableAmbulances] = useState<AmbulanceWithLocation[]>([]);
  const [hospitals, setHospitals] = useState<HospitalSummary[]>([]);

  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<IncidentDetail | null>(null);
  const [clinicalReq, setClinicalReq] = useState<ClinicalRequirementRecord | null>(null);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [recommendation, setRecommendation] = useState<RecommendationRunResult | null>(null);

  const [filterMode, setFilterMode] = useState<'ACTIVE' | 'ALL'>('ACTIVE');
  const [reportMode, setReportMode] = useState(false);
  const [showHospitals, setShowHospitals] = useState(true);
  const [followAssigned, setFollowAssigned] = useState(false);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);

  const [assignUnitId, setAssignUnitId] = useState('');
  const [reassignUnitId, setReassignUnitId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [recLoading, setRecLoading] = useState(false);
  const [assignLoading, setAssignLoading] = useState(false);
  const [gpsPicking, setGpsPicking] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [socketState, setSocketState] = useState<SocketState>('connecting');
  const [notificationCount, setNotificationCount] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [, setClockTick] = useState(0);

  const lastTimestampByAmbulanceRef = useRef<Map<string, number>>(new Map());
  const followAssignedRef = useRef(followAssigned);
  const selectedAssignedAmbIdRef = useRef<string | null>(null);

  useEffect(() => {
    followAssignedRef.current = followAssigned;
  }, [followAssigned]);

  const form = useForm<CreateIncidentFormValues>({
    resolver: zodResolver(createIncidentSchema),
    defaultValues: {
      incidentType: 'ROAD_TRAFFIC_ACCIDENT',
      severityLevel: 'CRITICAL',
      latitude: 12.9716,
      longitude: 77.5946,
      patientCount: 1,
      patientAgeGroup: '',
      patientSexCode: '',
      isSimulated: true,
    },
  });

  const watchedLat = form.watch('latitude');
  const watchedLng = form.watch('longitude');

  const focusOn = useCallback((latitude: number, longitude: number, zoom?: number) => {
    setFocusTarget({ latitude, longitude, zoom, nonce: Date.now() + Math.random() });
  }, []);

  const loadSnapshot = useCallback(async () => {
    setError(null);
    try {
      const [incList, ambList, availList, hospList] = await Promise.all([
        incidentsService.list({ limit: 100 }),
        ambulancesService.list(),
        ambulancesService.listAvailable(),
        hospitalsService.list(),
      ]);
      setIncidents(incList);
      setAmbulances(ambList);
      setAvailableAmbulances(availList);
      setHospitals(hospList);
      setLastSyncAt(new Date().toISOString());

      for (const amb of ambList) {
        if (amb.currentLocation?.recordedAt) {
          const ts = new Date(amb.currentLocation.recordedAt).getTime();
          if (Number.isFinite(ts)) {
            lastTimestampByAmbulanceRef.current.set(amb.id, ts);
          }
        }
      }

      setSelectedIncidentId((prev) => {
        if (prev && incList.some((i) => i.id === prev)) return prev;
        const firstActive = incList.find((i) => i.status !== 'CLOSED' && i.status !== 'CANCELLED');
        return firstActive?.id ?? incList[0]?.id ?? null;
      });
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to load control room data'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadIncidentContext = useCallback(async (incidentId: string) => {
    setDetailLoading(true);
    setRecommendation(null);
    try {
      const [detail, req, refs] = await Promise.all([
        incidentsService.getById(incidentId),
        incidentsService.getClinicalRequirements(incidentId).catch(() => null),
        referralsService.list({ incidentId }).catch(() => []),
      ]);
      setSelectedDetail(detail);
      setClinicalReq(req);
      setReferrals(refs);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to load incident details'));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    if (selectedIncidentId) {
      void loadIncidentContext(selectedIncidentId);
    } else {
      setSelectedDetail(null);
      setClinicalReq(null);
      setReferrals([]);
    }
  }, [selectedIncidentId, loadIncidentContext]);

  const assignedAmbulanceId = selectedDetail?.activePrimaryAssignment?.ambulanceId ?? null;
  useEffect(() => {
    selectedAssignedAmbIdRef.current = assignedAmbulanceId;
  }, [assignedAmbulanceId]);

  const assignedAmbulance = useMemo(
    () => ambulances.find((a) => a.id === assignedAmbulanceId) ?? null,
    [ambulances, assignedAmbulanceId],
  );

  const selectedIncidentSummary = useMemo(
    () => incidents.find((i) => i.id === selectedIncidentId) ?? null,
    [incidents, selectedIncidentId],
  );

  // Socket.IO live ambulance GPS updates + reconnection sync
  useEffect(() => {
    const socket = getRescueChainSocket();

    const handleConnect = () => {
      setSocketState('connected');
      socket.emit('room:join', { room: 'control-room' }, (ack?: { ok: boolean }) => {
        if (ack && !ack.ok) {
          setSocketState('error');
        }
      });
      void loadSnapshot();
    };

    const handleDisconnect = () => {
      setSocketState('disconnected');
    };

    const handleConnectError = () => {
      setSocketState('error');
    };

    const handleLocationUpdated = (event: AmbulanceLocationBroadcastEvent) => {
      const incomingTs = new Date(event.recordedAt).getTime();
      const prevTs = lastTimestampByAmbulanceRef.current.get(event.ambulanceId) ?? -Infinity;
      if (!Number.isFinite(incomingTs) || incomingTs < prevTs) {
        return;
      }
      lastTimestampByAmbulanceRef.current.set(event.ambulanceId, incomingTs);
      setLastSyncAt(new Date().toISOString());

      const { freshness, ageSeconds } = getClientLocationFreshness(event.recordedAt);
      setAmbulances((prev) =>
        prev.map((amb) =>
          amb.id === event.ambulanceId
            ? {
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
              }
            : amb,
        ),
      );

      if (followAssignedRef.current && selectedAssignedAmbIdRef.current === event.ambulanceId) {
        setFocusTarget({
          latitude: event.latitude,
          longitude: event.longitude,
          nonce: Date.now() + Math.random(),
        });
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ambulance:location_updated', handleLocationUpdated);

    if (socket.connected) {
      handleConnect();
    } else {
      setSocketState('connecting');
      socket.connect();
    }

    return () => {
      socket.emit('room:leave', { room: 'control-room' });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ambulance:location_updated', handleLocationUpdated);
    };
  }, [loadSnapshot]);

  // Refresh GPS freshness badges every 10s
  useEffect(() => {
    const timer = setInterval(() => setClockTick((t) => t + 1), 10_000);
    return () => clearInterval(timer);
  }, []);

  const visibleIncidents = useMemo(
    () =>
      filterMode === 'ACTIVE'
        ? incidents.filter((i) => i.status !== 'CLOSED' && i.status !== 'CANCELLED')
        : incidents,
    [incidents, filterMode],
  );

  const handleSelectIncident = useCallback(
    (incidentId: string) => {
      setReportMode(false);
      setSelectedIncidentId(incidentId);
      setActionMessage(null);
      const found = incidents.find((i) => i.id === incidentId);
      if (found) {
        focusOn(found.latitude, found.longitude, 13);
      }
    },
    [incidents, focusOn],
  );

  const handlePickMapLocation = useCallback(
    (coords: { latitude: number; longitude: number }) => {
      form.setValue('latitude', coords.latitude, { shouldValidate: true });
      form.setValue('longitude', coords.longitude, { shouldValidate: true });
    },
    [form],
  );

  const handleUseBrowserGps = () => {
    if (!navigator.geolocation) {
      setError('Browser GPS is not supported on this device.');
      return;
    }
    setGpsPicking(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        form.setValue('latitude', lat, { shouldValidate: true });
        form.setValue('longitude', lng, { shouldValidate: true });
        focusOn(lat, lng, 14);
        setGpsPicking(false);
      },
      () => {
        setError('Unable to fetch browser GPS coordinates. Pick a point on the map instead.');
        setGpsPicking(false);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const onCreateIncident = async (values: CreateIncidentFormValues) => {
    setError(null);
    setActionMessage(null);
    try {
      const created = await incidentsService.create({
        incidentType: values.incidentType,
        severityLevel: values.severityLevel,
        latitude: values.latitude,
        longitude: values.longitude,
        addressSummary: values.addressSummary,
        landmark: values.landmark || null,
        callerSummary: values.callerSummary || null,
        patientCount: values.patientCount,
        patientAgeGroup: values.patientAgeGroup ? values.patientAgeGroup : null,
        patientSexCode: values.patientSexCode ? values.patientSexCode : null,
        isSimulated: values.isSimulated,
      });

      setActionMessage(`Emergency ${created.incidentCode} registered.`);
      setNotificationCount((c) => c + 1);
      setReportMode(false);
      form.reset();
      await loadSnapshot();
      setSelectedIncidentId(created.id);
      focusOn(created.latitude, created.longitude, 14);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to register emergency'));
    }
  };

  const handleAssignAmbulance = async () => {
    if (!selectedIncidentId || !assignUnitId) return;
    setAssignLoading(true);
    setError(null);
    setActionMessage(null);
    try {
      await incidentsService.assignAmbulance(selectedIncidentId, assignUnitId);
      setActionMessage('Ambulance dispatched successfully.');
      setNotificationCount((c) => c + 1);
      setAssignUnitId('');
      await Promise.all([loadSnapshot(), loadIncidentContext(selectedIncidentId)]);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to assign ambulance'));
    } finally {
      setAssignLoading(false);
    }
  };

  const handleReassignAmbulance = async () => {
    if (!selectedIncidentId || !reassignUnitId || reassignReason.trim().length < 3) return;
    setAssignLoading(true);
    setError(null);
    setActionMessage(null);
    try {
      await incidentsService.reassignAmbulance(
        selectedIncidentId,
        reassignUnitId,
        reassignReason.trim(),
      );
      setActionMessage('Ambulance reassigned successfully.');
      setNotificationCount((c) => c + 1);
      setReassignUnitId('');
      setReassignReason('');
      await Promise.all([loadSnapshot(), loadIncidentContext(selectedIncidentId)]);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to reassign ambulance'));
    } finally {
      setAssignLoading(false);
    }
  };

  const handleEvaluateHospitals = async () => {
    if (!selectedIncidentId) return;
    setRecLoading(true);
    setError(null);
    try {
      const result = await incidentsService.runRecommendations(selectedIncidentId, 25000);
      setRecommendation(result);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to evaluate nearby hospitals'));
    } finally {
      setRecLoading(false);
    }
  };

  const hospitalNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hospitals) map.set(h.id, h.name);
    return map;
  }, [hospitals]);

  const draftLocation = useMemo(() => {
    if (!reportMode) return null;
    const lat = Number(watchedLat);
    const lng = Number(watchedLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { latitude: lat, longitude: lng };
  }, [reportMode, watchedLat, watchedLng]);

  const ambulanceDistanceToScene =
    assignedAmbulance?.currentLocation && selectedDetail
      ? haversineMeters(
          assignedAmbulance.currentLocation.latitude,
          assignedAmbulance.currentLocation.longitude,
          selectedDetail.latitude,
          selectedDetail.longitude,
        )
      : null;

  const assignedFreshness = assignedAmbulance?.currentLocation
    ? getClientLocationFreshness(assignedAmbulance.currentLocation.recordedAt)
    : null;

  if (loading) return <LoadingState message="Initializing live control room map..." />;

  const socketBadgeColor =
    socketState === 'connected'
      ? 'green'
      : socketState === 'connecting'
        ? 'yellow'
        : 'red';

  const activeCount = incidents.filter((i) => i.status !== 'CLOSED' && i.status !== 'CANCELLED').length;

  return (
    <Flex direction="column" h={{ base: 'auto', lg: 'calc(100vh - 64px)' }} bg="gray.100">
      {/* Compact Operational Status Strip */}
      <Flex
        bg="white"
        borderBottomWidth="1px"
        borderColor="gray.200"
        px={4}
        py={2}
        align="center"
        justify="space-between"
        wrap="wrap"
        gap={2}
      >
        <HStack spacing={3} wrap="wrap">
          <Badge colorScheme={socketBadgeColor} display="inline-flex" alignItems="center" gap={1} px={2} py={0.5}>
            <Icon as={socketState === 'connected' ? Wifi : WifiOff} boxSize={3} />
            {socketState === 'connected' ? 'LIVE SOCKET' : socketState.toUpperCase()}
          </Badge>
          <Text fontSize="xs" color="gray.600">
            <strong>{activeCount}</strong> active · <strong>{availableAmbulances.length}</strong> units available
          </Text>
          {lastSyncAt && (
            <Text fontSize="xs" color="gray.400" display={{ base: 'none', md: 'inline' }}>
              Synced {new Date(lastSyncAt).toLocaleTimeString()}
            </Text>
          )}
        </HStack>

        <HStack spacing={2} wrap="wrap">
          <Button
            size="xs"
            variant={showHospitals ? 'solid' : 'outline'}
            colorScheme={showHospitals ? 'blue' : 'gray'}
            leftIcon={<Building2 size={13} />}
            onClick={() => setShowHospitals((v) => !v)}
          >
            Hospitals
          </Button>
          <Button
            size="xs"
            variant={followAssigned ? 'solid' : 'outline'}
            colorScheme={followAssigned ? 'teal' : 'gray'}
            isDisabled={!assignedAmbulanceId}
            leftIcon={<Crosshair size={13} />}
            onClick={() => setFollowAssigned((v) => !v)}
          >
            Follow Unit
          </Button>
          <Button
            size="xs"
            variant="outline"
            leftIcon={<RefreshCw size={13} />}
            onClick={() => {
              void loadSnapshot();
              if (selectedIncidentId) void loadIncidentContext(selectedIncidentId);
            }}
          >
            Sync
          </Button>
          <HStack
            spacing={1}
            px={2}
            py={0.5}
            borderRadius="md"
            bg={notificationCount > 0 ? 'blue.50' : 'gray.50'}
            borderWidth="1px"
            borderColor={notificationCount > 0 ? 'blue.200' : 'gray.200'}
            cursor="pointer"
            onClick={() => setNotificationCount(0)}
            title="Clear session alerts"
          >
            <Icon as={Bell} boxSize={3} color={notificationCount > 0 ? 'blue.600' : 'gray.500'} />
            <Text fontSize="xs" fontWeight="semibold" color={notificationCount > 0 ? 'blue.700' : 'gray.600'}>
              {notificationCount}
            </Text>
          </HStack>
        </HStack>
      </Flex>

      {/* Inline Feedback */}
      {(error || actionMessage) && (
        <Box px={4} pt={2} bg="gray.100">
          {error && <ErrorState message={error} onRetry={() => void loadSnapshot()} />}
          {actionMessage && (
            <Flex
              p={2}
              bg="green.50"
              borderWidth="1px"
              borderColor="green.200"
              borderRadius="md"
              align="center"
              justify="space-between"
            >
              <Text fontSize="xs" fontWeight="medium" color="green.800">
                {actionMessage}
              </Text>
              <Button size="xs" variant="ghost" onClick={() => setActionMessage(null)}>
                <X size={12} />
              </Button>
            </Flex>
          )}
        </Box>
      )}

      {/* Three-Panel Map-First Workspace */}
      <Grid
        flex={1}
        minH={0}
        templateColumns={{ base: '1fr', lg: '290px 1fr 370px' }}
        gap={0}
      >
        {/* LEFT PANEL: Emergency Cases */}
        <Flex
          direction="column"
          bg="white"
          borderRightWidth={{ lg: '1px' }}
          borderBottomWidth={{ base: '1px', lg: '0' }}
          borderColor="gray.200"
          minH={0}
          maxH={{ base: '280px', lg: 'none' }}
        >
          <Box p={3} borderBottomWidth="1px" borderColor="gray.100">
            <Button
              w="full"
              size="sm"
              colorScheme="red"
              leftIcon={<Plus size={15} />}
              onClick={() => {
                setReportMode(true);
                setActionMessage(null);
              }}
            >
              Report Emergency
            </Button>

            <HStack mt={2.5} spacing={1}>
              <Button
                flex={1}
                size="xs"
                variant={filterMode === 'ACTIVE' ? 'solid' : 'ghost'}
                colorScheme={filterMode === 'ACTIVE' ? 'blue' : 'gray'}
                onClick={() => setFilterMode('ACTIVE')}
              >
                Active ({activeCount})
              </Button>
              <Button
                flex={1}
                size="xs"
                variant={filterMode === 'ALL' ? 'solid' : 'ghost'}
                colorScheme={filterMode === 'ALL' ? 'blue' : 'gray'}
                onClick={() => setFilterMode('ALL')}
              >
                All ({incidents.length})
              </Button>
            </HStack>
          </Box>

          <Box flex={1} overflowY="auto" p={2}>
            {visibleIncidents.length === 0 ? (
              <EmptyState
                title="No emergencies"
                description="Click Report Emergency above to register a new case and pin its location."
              />
            ) : (
              <Stack spacing={2}>
                {visibleIncidents.map((inc) => {
                  const isSelected = !reportMode && inc.id === selectedIncidentId;
                  return (
                    <Box
                      key={inc.id}
                      as="button"
                      type="button"
                      w="full"
                      textAlign="left"
                      p={3}
                      borderRadius="lg"
                      borderWidth="1px"
                      borderColor={isSelected ? 'blue.500' : 'gray.200'}
                      bg={isSelected ? 'blue.50' : 'white'}
                      _hover={{ borderColor: isSelected ? 'blue.500' : 'gray.300', bg: isSelected ? 'blue.50' : 'gray.50' }}
                      onClick={() => handleSelectIncident(inc.id)}
                    >
                      <HStack justify="space-between" mb={1}>
                        <HStack spacing={1}>
                          <Text fontSize="xs" fontWeight="bold" color="gray.900">
                            {inc.incidentCode}
                          </Text>
                          <SimulatedTag isSimulated={inc.isSimulated} />
                        </HStack>
                        <StatusBadge status={inc.severityLevel} />
                      </HStack>
                      <Text fontSize="xs" color="gray.700" noOfLines={1}>
                        {inc.addressSummary}
                      </Text>
                      <HStack justify="space-between" mt={1.5}>
                        <StatusBadge status={inc.status} />
                        <Text fontSize="0.65rem" color="gray.400">
                          {new Date(inc.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </Text>
                      </HStack>
                    </Box>
                  );
                })}
              </Stack>
            )}
          </Box>
        </Flex>

        {/* CENTRE: Main Interactive Map */}
        <Box position="relative" minH={{ base: '420px', lg: '0' }} bg="gray.200">
          <ControlRoomLeafletMap
            ambulances={ambulances}
            incidents={visibleIncidents}
            hospitals={hospitals}
            selectedIncidentId={reportMode ? null : selectedIncidentId}
            assignedAmbulanceId={reportMode ? null : assignedAmbulanceId}
            confirmedHospitalId={reportMode ? null : selectedDetail?.selectedHospitalId ?? null}
            pickLocationMode={reportMode}
            draftLocation={draftLocation}
            focusTarget={focusTarget}
            showHospitals={showHospitals}
            onSelectIncident={handleSelectIncident}
            onPickLocation={handlePickMapLocation}
            height="100%"
          />

          {reportMode && (
            <Box
              position="absolute"
              top={3}
              left="50%"
              transform="translateX(-50%)"
              zIndex={500}
              bg="blue.700"
              color="white"
              px={4}
              py={1.5}
              borderRadius="full"
              shadow="md"
              pointerEvents="none"
            >
              <HStack spacing={1.5}>
                <Icon as={MapPin} boxSize={3.5} />
                <Text fontSize="xs" fontWeight="semibold">
                  Click anywhere on the map to place the accident location
                </Text>
              </HStack>
            </Box>
          )}

          {/* Compact floating map legend */}
          <Box
            position="absolute"
            bottom={3}
            left={3}
            zIndex={450}
            bg="whiteAlpha.900"
            backdropFilter="blur(4px)"
            px={3}
            py={2}
            borderRadius="md"
            borderWidth="1px"
            borderColor="gray.200"
            shadow="sm"
            fontSize="0.65rem"
          >
            <HStack spacing={3} wrap="wrap" color="gray.700">
              <HStack spacing={1}>
                <Box w={2.5} h={2.5} borderRadius="full" bg="red.500" />
                <span>Accident</span>
              </HStack>
              <HStack spacing={1}>
                <Box w={2.5} h={2.5} borderRadius="full" bg="green.500" />
                <span>Fresh GPS</span>
              </HStack>
              <HStack spacing={1}>
                <Box w={2.5} h={2.5} borderRadius="full" bg="orange.500" />
                <span>Stale GPS</span>
              </HStack>
              <HStack spacing={1}>
                <Box
                  w={3.5}
                  h={3.5}
                  borderRadius="sm"
                  bg="blue.800"
                  color="white"
                  fontWeight="bold"
                  display="flex"
                  alignItems="center"
                  justifyContent="center"
                >
                  H
                </Box>
                <span>Hospital (Dir.)</span>
              </HStack>
            </HStack>
          </Box>
        </Box>

        {/* RIGHT PANEL: Report Emergency Form OR Selected Emergency Details */}
        <Flex
          direction="column"
          bg="white"
          borderLeftWidth={{ lg: '1px' }}
          borderTopWidth={{ base: '1px', lg: '0' }}
          borderColor="gray.200"
          minH={0}
          overflowY="auto"
        >
          {reportMode ? (
            <Box p={4}>
              <HStack justify="space-between" mb={3}>
                <Heading size="sm">Report New Emergency</Heading>
                <Button size="xs" variant="ghost" onClick={() => setReportMode(false)}>
                  <X size={15} />
                </Button>
              </HStack>

              <form onSubmit={form.handleSubmit(onCreateIncident)} noValidate>
                <Stack spacing={3}>
                  <Button
                    size="xs"
                    variant="outline"
                    colorScheme="blue"
                    leftIcon={<Crosshair size={13} />}
                    isLoading={gpsPicking}
                    onClick={handleUseBrowserGps}
                  >
                    Use My Current GPS
                  </Button>

                  <HStack spacing={2}>
                    <FormControl isInvalid={Boolean(form.formState.errors.latitude)}>
                      <FormLabel fontSize="xs" mb={1}>
                        Latitude
                      </FormLabel>
                      <Input size="sm" type="number" step="any" {...form.register('latitude')} />
                      <FormErrorMessage>{form.formState.errors.latitude?.message}</FormErrorMessage>
                    </FormControl>
                    <FormControl isInvalid={Boolean(form.formState.errors.longitude)}>
                      <FormLabel fontSize="xs" mb={1}>
                        Longitude
                      </FormLabel>
                      <Input size="sm" type="number" step="any" {...form.register('longitude')} />
                      <FormErrorMessage>{form.formState.errors.longitude?.message}</FormErrorMessage>
                    </FormControl>
                  </HStack>

                  <FormControl isInvalid={Boolean(form.formState.errors.addressSummary)}>
                    <FormLabel fontSize="xs" mb={1}>
                      Address / Scene Description
                    </FormLabel>
                    <Input
                      size="sm"
                      placeholder="Road, junction, or area"
                      {...form.register('addressSummary')}
                    />
                    <FormErrorMessage>
                      {form.formState.errors.addressSummary?.message}
                    </FormErrorMessage>
                  </FormControl>

                  <FormControl>
                    <FormLabel fontSize="xs" mb={1}>
                      Landmark (optional)
                    </FormLabel>
                    <Input size="sm" placeholder="Nearby building / signal" {...form.register('landmark')} />
                  </FormControl>

                  <HStack spacing={2}>
                    <FormControl isInvalid={Boolean(form.formState.errors.incidentType)}>
                      <FormLabel fontSize="xs" mb={1}>
                        Type
                      </FormLabel>
                      <Select size="sm" {...form.register('incidentType')}>
                        <option value="ROAD_TRAFFIC_ACCIDENT">Road Traffic Accident</option>
                        <option value="CARDIAC_EMERGENCY">Cardiac Emergency</option>
                        <option value="TRAUMA_FALL">Severe Trauma / Fall</option>
                        <option value="STROKE">Suspected Stroke</option>
                        <option value="RESPIRATORY_DISTRESS">Respiratory Distress</option>
                        <option value="BURN_INJURY">Burn Injury</option>
                        <option value="MEDICAL_EMERGENCY">Other Medical Emergency</option>
                      </Select>
                    </FormControl>
                    <FormControl>
                      <FormLabel fontSize="xs" mb={1}>
                        Severity
                      </FormLabel>
                      <Select size="sm" {...form.register('severityLevel')}>
                        <option value="CRITICAL">CRITICAL</option>
                        <option value="HIGH">HIGH</option>
                        <option value="MODERATE">MODERATE</option>
                        <option value="LOW">LOW</option>
                      </Select>
                    </FormControl>
                  </HStack>

                  <FormControl>
                    <FormLabel fontSize="xs" mb={1}>
                      Caller Details (optional)
                    </FormLabel>
                    <Textarea
                      size="sm"
                      rows={2}
                      placeholder="Caller name / phone / brief note"
                      {...form.register('callerSummary')}
                    />
                  </FormControl>

                  <HStack spacing={2}>
                    <FormControl isInvalid={Boolean(form.formState.errors.patientCount)}>
                      <FormLabel fontSize="xs" mb={1}>
                        Patients
                      </FormLabel>
                      <Input size="sm" type="number" min={1} {...form.register('patientCount')} />
                    </FormControl>
                    <FormControl>
                      <FormLabel fontSize="xs" mb={1}>
                        Age Group
                      </FormLabel>
                      <Select size="sm" {...form.register('patientAgeGroup')}>
                        <option value="">Unknown</option>
                        <option value="NEONATE">Neonate</option>
                        <option value="INFANT">Infant</option>
                        <option value="CHILD">Child</option>
                        <option value="ADULT">Adult</option>
                        <option value="ELDERLY">Elderly</option>
                      </Select>
                    </FormControl>
                    <FormControl>
                      <FormLabel fontSize="xs" mb={1}>
                        Sex
                      </FormLabel>
                      <Select size="sm" {...form.register('patientSexCode')}>
                        <option value="">Unknown</option>
                        <option value="MALE">Male</option>
                        <option value="FEMALE">Female</option>
                        <option value="OTHER">Other</option>
                      </Select>
                    </FormControl>
                  </HStack>

                  <Checkbox size="sm" colorScheme="orange" {...form.register('isSimulated')}>
                    Mark as simulated / demo emergency
                  </Checkbox>

                  <Button
                    type="submit"
                    colorScheme="red"
                    size="sm"
                    isLoading={form.formState.isSubmitting}
                    w="full"
                  >
                    Register & Pin Emergency
                  </Button>
                </Stack>
              </form>
            </Box>
          ) : !selectedIncidentSummary ? (
            <Box p={6}>
              <EmptyState
                title="Select an emergency"
                description="Choose a case from the left panel or click a marker on the map to inspect details, dispatch units, and evaluate hospitals."
              />
            </Box>
          ) : detailLoading && !selectedDetail ? (
            <Box p={6}>
              <LoadingState message="Loading emergency details..." />
            </Box>
          ) : (
            <Flex direction="column" flex={1} minH={0}>
              {/* Selected case header */}
              <Box p={4} borderBottomWidth="1px" borderColor="gray.100">
                <HStack justify="space-between" align="start">
                  <Box>
                    <HStack spacing={1.5} wrap="wrap">
                      <Heading size="sm">{selectedIncidentSummary.incidentCode}</Heading>
                      <SimulatedTag isSimulated={selectedIncidentSummary.isSimulated} />
                    </HStack>
                    <Text fontSize="xs" color="gray.600" mt={0.5}>
                      {selectedIncidentSummary.incidentType.replace(/_/g, ' ')}
                    </Text>
                  </Box>
                  <StatusBadge status={selectedIncidentSummary.severityLevel} />
                </HStack>
                <HStack spacing={2} mt={2}>
                  <StatusBadge status={selectedDetail?.status ?? selectedIncidentSummary.status} />
                  {selectedDetail?.selectedHospitalId && (
                    <Badge colorScheme="teal" fontSize="0.65rem">
                      Dest:{' '}
                      {hospitalNameById.get(selectedDetail.selectedHospitalId) ?? 'Selected Hospital'}
                    </Badge>
                  )}
                </HStack>
              </Box>

              {/* Contextual detail tabs */}
              <Tabs size="sm" colorScheme="blue" display="flex" flexDirection="column" flex={1} minH={0}>
                <TabList px={3} borderBottomWidth="1px" borderColor="gray.100">
                  <Tab fontWeight="medium">Overview</Tab>
                  <Tab fontWeight="medium">Dispatch</Tab>
                  <Tab fontWeight="medium">Hospitals</Tab>
                </TabList>

                <TabPanels flex={1} overflowY="auto">
                  {/* TAB 1: Overview & Patient Assessment */}
                  <TabPanel p={4}>
                    <Stack spacing={4}>
                      <Box>
                        <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">
                          Accident Location
                        </Text>
                        <Text fontSize="sm" color="gray.900" mt={1}>
                          {selectedDetail?.addressSummary ?? selectedIncidentSummary.addressSummary}
                        </Text>
                        {selectedDetail?.landmark && (
                          <Text fontSize="xs" color="gray.600">
                            Landmark: {selectedDetail.landmark}
                          </Text>
                        )}
                        <Text fontSize="xs" color="gray.500" mt={0.5}>
                          {selectedIncidentSummary.latitude.toFixed(5)},{' '}
                          {selectedIncidentSummary.longitude.toFixed(5)}
                        </Text>
                      </Box>

                      <Divider />

                      <Box>
                        <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">
                          Caller & Patient Summary
                        </Text>
                        <Stack spacing={1} mt={1} fontSize="xs" color="gray.700">
                          <Text>
                            <strong>Patients:</strong>{' '}
                            {selectedDetail?.patientCount ?? selectedIncidentSummary.patientCount}
                          </Text>
                          {selectedDetail?.patientAgeGroup && (
                            <Text>
                              <strong>Age Group:</strong> {selectedDetail.patientAgeGroup}
                            </Text>
                          )}
                          {selectedDetail?.patientSexCode && (
                            <Text>
                              <strong>Sex:</strong> {selectedDetail.patientSexCode}
                            </Text>
                          )}
                          <Text>
                            <strong>Caller:</strong>{' '}
                            {selectedDetail?.callerSummary || 'Not recorded'}
                          </Text>
                        </Stack>
                      </Box>

                      <Divider />

                      <Box>
                        <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">
                          Clinical Requirements (Medical Staff)
                        </Text>
                        {clinicalReq ? (
                          <Box mt={1.5} p={2.5} bg="gray.50" borderRadius="md" borderWidth="1px">
                            <HStack spacing={2} wrap="wrap" mb={1}>
                              <Badge colorScheme="purple">v{clinicalReq.versionNumber}</Badge>
                              <Badge>{clinicalReq.consciousnessLevel}</Badge>
                              {clinicalReq.airwayConcern && <Badge colorScheme="red">Airway</Badge>}
                              {clinicalReq.oxygenRequired && <Badge colorScheme="blue">Oxygen</Badge>}
                              {clinicalReq.ventilatorLikelyNeeded && (
                                <Badge colorScheme="orange">Ventilator</Badge>
                              )}
                            </HStack>
                            {clinicalReq.stabilizationNotes && (
                              <Text fontSize="xs" color="gray.700" mt={1}>
                                {clinicalReq.stabilizationNotes}
                              </Text>
                            )}
                            {clinicalReq.requiredCapabilities.length > 0 && (
                              <HStack spacing={1} wrap="wrap" mt={2}>
                                {clinicalReq.requiredCapabilities.map((cap) => (
                                  <Badge
                                    key={cap.capabilityId}
                                    colorScheme={cap.priority === 'MANDATORY' ? 'red' : 'gray'}
                                    fontSize="0.6rem"
                                  >
                                    {cap.capabilityName ?? cap.capabilityCode ?? 'Capability'} ({cap.priority})
                                  </Badge>
                                ))}
                              </HStack>
                            )}
                          </Box>
                        ) : (
                          <Text fontSize="xs" color="gray.500" mt={1}>
                            No patient assessment submitted yet. Only authorized medical staff can
                            record clinical requirements.
                          </Text>
                        )}
                      </Box>
                    </Stack>
                  </TabPanel>

                  {/* TAB 2: Ambulance Dispatch & Live GPS */}
                  <TabPanel p={4}>
                    <Stack spacing={4}>
                      {selectedDetail?.activePrimaryAssignment ? (
                        <Box p={3} bg="blue.50" borderRadius="lg" borderWidth="1px" borderColor="blue.200">
                          <HStack justify="space-between">
                            <Text fontSize="sm" fontWeight="bold" color="blue.900">
                              {assignedAmbulance?.callSign ??
                                selectedDetail.activePrimaryAssignment.ambulanceCallSign ??
                                'Assigned Unit'}
                            </Text>
                            <StatusBadge status={selectedDetail.activePrimaryAssignment.status} />
                          </HStack>
                          <Text fontSize="xs" color="blue.800" mt={1}>
                            Type: {assignedAmbulance?.ambulanceType ?? 'N/A'}
                          </Text>
                          {assignedAmbulance?.currentLocation ? (
                            <Stack spacing={1} mt={2} fontSize="xs" color="gray.800">
                              <HStack spacing={1.5}>
                                <Badge
                                  colorScheme={
                                    assignedFreshness?.freshness === 'FRESH'
                                      ? 'green'
                                      : assignedFreshness?.freshness === 'STALE'
                                        ? 'orange'
                                        : 'red'
                                  }
                                >
                                  GPS {assignedFreshness?.freshness}
                                  {assignedFreshness?.ageSeconds !== null
                                    ? ` (${assignedFreshness?.ageSeconds}s ago)`
                                    : ''}
                                </Badge>
                                {(assignedAmbulance.currentLocation.isSimulated ||
                                  assignedAmbulance.isSimulated) && (
                                  <Badge colorScheme="orange">SIMULATED GPS</Badge>
                                )}
                              </HStack>
                              <Text>
                                Coords: {assignedAmbulance.currentLocation.latitude.toFixed(5)},{' '}
                                {assignedAmbulance.currentLocation.longitude.toFixed(5)}
                              </Text>
                              <Text>
                                Distance to scene:{' '}
                                <strong>{formatDistance(ambulanceDistanceToScene)}</strong>{' '}
                                (straight-line)
                              </Text>
                            </Stack>
                          ) : (
                            <Text fontSize="xs" color="gray.600" mt={2}>
                              No GPS signal received from this unit yet.
                            </Text>
                          )}
                        </Box>
                      ) : (
                        <Box p={3} bg="gray.50" borderRadius="md" borderWidth="1px">
                          <Text fontSize="xs" color="gray.600">
                            No ambulance assigned yet.
                          </Text>
                        </Box>
                      )}

                      {!selectedDetail?.activePrimaryAssignment &&
                        selectedDetail?.status === 'REPORTED' && (
                          <Stack spacing={2}>
                            <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">
                              Assign Available Ambulance
                            </Text>
                            {availableAmbulances.length === 0 ? (
                              <Text fontSize="xs" color="orange.600">
                                No ambulances are currently marked AVAILABLE.
                              </Text>
                            ) : (
                              <>
                                <Select
                                  size="sm"
                                  placeholder="Select available unit"
                                  value={assignUnitId}
                                  onChange={(e) => setAssignUnitId(e.target.value)}
                                >
                                  {availableAmbulances.map((amb) => {
                                    const dist =
                                      amb.currentLocation && selectedDetail
                                        ? haversineMeters(
                                            amb.currentLocation.latitude,
                                            amb.currentLocation.longitude,
                                            selectedDetail.latitude,
                                            selectedDetail.longitude,
                                          )
                                        : null;
                                    return (
                                      <option key={amb.id} value={amb.id}>
                                        {amb.callSign} ({amb.ambulanceType})
                                        {dist !== null ? ` · ${formatDistance(dist)}` : ''}
                                        {amb.isSimulated ? ' [SIM]' : ''}
                                      </option>
                                    );
                                  })}
                                </Select>
                                <Button
                                  size="sm"
                                  colorScheme="blue"
                                  isDisabled={!assignUnitId}
                                  isLoading={assignLoading}
                                  onClick={() => void handleAssignAmbulance()}
                                >
                                  Dispatch Ambulance
                                </Button>
                              </>
                            )}
                          </Stack>
                        )}

                      {selectedDetail?.activePrimaryAssignment &&
                        availableAmbulances.length > 0 &&
                        selectedDetail.status !== 'CLOSED' &&
                        selectedDetail.status !== 'CANCELLED' && (
                          <>
                            <Divider />
                            <Stack spacing={2}>
                              <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">
                                Reassign Unit
                              </Text>
                              <Select
                                size="sm"
                                placeholder="Select replacement unit"
                                value={reassignUnitId}
                                onChange={(e) => setReassignUnitId(e.target.value)}
                              >
                                {availableAmbulances.map((amb) => (
                                  <option key={amb.id} value={amb.id}>
                                    {amb.callSign} ({amb.ambulanceType})
                                  </option>
                                ))}
                              </Select>
                              <Input
                                size="sm"
                                placeholder="Reason for reassignment (min 3 chars)"
                                value={reassignReason}
                                onChange={(e) => setReassignReason(e.target.value)}
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                colorScheme="orange"
                                isDisabled={!reassignUnitId || reassignReason.trim().length < 3}
                                isLoading={assignLoading}
                                onClick={() => void handleReassignAmbulance()}
                              >
                                Reassign Ambulance
                              </Button>
                            </Stack>
                          </>
                        )}
                    </Stack>
                  </TabPanel>

                  {/* TAB 3: Hospitals, Recommendations & Acceptance */}
                  <TabPanel p={4}>
                    <Stack spacing={4}>
                      <Button
                        size="sm"
                        colorScheme="blue"
                        isLoading={recLoading}
                        onClick={() => void handleEvaluateHospitals()}
                      >
                        Evaluate Nearby Hospitals
                      </Button>

                      <Box p={2} bg="gray.50" borderRadius="md" borderWidth="1px" borderColor="gray.200">
                        <Text fontSize="0.7rem" color="gray.600">
                          Recommendations use filter-first capability matching, then evidence tier
                          and travel time. Directory profiles are <strong>NOT verified live</strong>.
                        </Text>
                      </Box>

                      {recommendation && (
                        <Stack spacing={3}>
                          {!recommendation.osrmAvailable && (
                            <Box p={2} bg="orange.50" borderRadius="md" borderWidth="1px" borderColor="orange.200">
                              <Text fontSize="0.7rem" color="orange.800">
                                OSRM road routing server unavailable — showing straight-line
                                distances only (no fake road ETAs).
                              </Text>
                            </Box>
                          )}
                          <RecommendationGroup
                            title="Verified Ready"
                            colorScheme="green"
                            items={recommendation.verifiedReady}
                          />
                          <RecommendationGroup
                            title="Conditionally Ready"
                            colorScheme="teal"
                            items={recommendation.conditionallyReady}
                          />
                          <RecommendationGroup
                            title="Unverified / Stale"
                            colorScheme="orange"
                            items={recommendation.unverifiedOrStale}
                          />
                          <RecommendationGroup
                            title="Not Ready"
                            colorScheme="red"
                            items={recommendation.notReady}
                          />
                          <RecommendationGroup
                            title="Excluded (Missing Capability)"
                            colorScheme="gray"
                            items={recommendation.excluded}
                          />
                        </Stack>
                      )}

                      <Divider />

                      <Box>
                        <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase" mb={2}>
                          Hospital Acceptance / Referrals ({referrals.length})
                        </Text>
                        {referrals.length === 0 ? (
                          <Text fontSize="xs" color="gray.500">
                            No referrals sent for this emergency yet. Use the Coordination view to
                            verify readiness and send referral requests.
                          </Text>
                        ) : (
                          <Stack spacing={2}>
                            {referrals.map((ref) => (
                              <Box key={ref.id} p={2.5} borderWidth="1px" borderRadius="md">
                                <HStack justify="space-between">
                                  <Text fontSize="xs" fontWeight="bold">
                                    {hospitalNameById.get(ref.hospitalId) ?? ref.referralCode}
                                  </Text>
                                  <StatusBadge status={ref.status} />
                                </HStack>
                                <Text fontSize="0.7rem" color="gray.500" mt={0.5}>
                                  {ref.referralCode}
                                  {ref.isSimulatedHospitalResponse ? ' · SIMULATED RESPONSE' : ''}
                                </Text>
                                {ref.rejectionReason && (
                                  <Text fontSize="xs" color="red.600" mt={1}>
                                    Rejection reason: {ref.rejectionReason}
                                  </Text>
                                )}
                              </Box>
                            ))}
                          </Stack>
                        )}
                      </Box>

                      <Text fontSize="0.65rem" color="gray.400">
                        Live push gap: hospital acceptance and referral changes currently update on
                        Sync/reconnect (only ambulance GPS events are broadcast by Socket.IO).
                      </Text>
                    </Stack>
                  </TabPanel>
                </TabPanels>
              </Tabs>
            </Flex>
          )}
        </Flex>
      </Grid>
    </Flex>
  );
}
