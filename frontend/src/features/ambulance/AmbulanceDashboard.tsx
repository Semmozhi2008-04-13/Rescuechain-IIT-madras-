'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Icon,
  Select,
  Stack,
  Text,
  Textarea,
} from '@chakra-ui/react';
import {
  Building2,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/components/AuthContext';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SimulatedTag,
  StatusBadge,
} from '@/components/StateViews';
import { AmbulanceGpsTracker } from '@/features/gps/AmbulanceGpsTracker';
import type { AmbulanceWithLocation } from '@/lib/gpsTypes';
import {
  ambulancesService,
  hospitalsService,
  incidentsService,
} from '@/lib/services/apiServices';
import {
  extractApiErrorMessage,
  type CapabilityCatalogItem,
  type HospitalDetail,
  type HospitalSummary,
  type IncidentDetail,
  type OverpassSearchResult,
  type RankedRecommendationItem,
  type RecommendationRunResult,
} from '@/lib/services/contracts';
import { getRescueChainSocket } from '@/lib/socketClient';

const ControlRoomLeafletMap = dynamic(
  () =>
    import('@/features/control-room/ControlRoomLeafletMap').then(
      (mod) => mod.ControlRoomLeafletMap,
    ),
  { ssr: false },
);

const ALLOWED_NEXT_MILESTONES: Record<string, string[]> = {
  ASSIGNED: ['ACCEPTED', 'EN_ROUTE_TO_SCENE'],
  ACCEPTED: ['EN_ROUTE_TO_SCENE'],
  EN_ROUTE_TO_SCENE: ['ON_SCENE'],
  ON_SCENE: ['TRANSPORTING'],
  TRANSPORTING: ['ARRIVED_AT_HOSPITAL'],
  ARRIVED_AT_HOSPITAL: ['HANDOVER_COMPLETE'],
  HANDOVER_COMPLETE: ['COMPLETED'],
};

const MILESTONE_LABELS: Record<string, string> = {
  ACCEPTED: 'Accept Assignment',
  EN_ROUTE_TO_SCENE: 'En Route to Scene',
  ON_SCENE: 'Arrived at Scene',
  TRANSPORTING: 'Patient Onboard · Transporting',
  ARRIVED_AT_HOSPITAL: 'Arrived at Hospital',
  HANDOVER_COMPLETE: 'Handover Complete',
  COMPLETED: 'Complete Assignment',
};

function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined) return 'N/A';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'Not available';
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

export function AmbulanceDashboard() {
  const { user } = useAuth();
  const [ambulance, setAmbulance] = useState<AmbulanceWithLocation | null>(null);
  const [activeIncident, setActiveIncident] = useState<IncidentDetail | null>(null);
  const [confirmedHospital, setConfirmedHospital] = useState<HospitalDetail | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilityCatalogItem[]>([]);
  const [selectedCapabilityIds, setSelectedCapabilityIds] = useState<string[]>([]);
  const [consciousnessLevel, setConsciousnessLevel] = useState<
    'ALERT' | 'VERBAL' | 'PAIN' | 'UNRESPONSIVE' | 'UNKNOWN'
  >('UNKNOWN');
  const [airwayConcern, setAirwayConcern] = useState(false);
  const [oxygenRequired, setOxygenRequired] = useState(false);
  const [ventilatorLikelyNeeded, setVentilatorLikelyNeeded] = useState(false);
  const [notes, setNotes] = useState('');

  // Hospital Finder state (owned by the Ambulance Crew, NOT the Control Room)
  const [searchRadiusMeters, setSearchRadiusMeters] = useState(10000);
  const [recommendation, setRecommendation] = useState<RecommendationRunResult | null>(null);
  const [osmResult, setOsmResult] = useState<OverpassSearchResult | null>(null);
  const [finderLoading, setFinderLoading] = useState(false);
  const [selectingHospitalId, setSelectingHospitalId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [milestoneLoading, setMilestoneLoading] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [amb, incList, capCatalog] = await Promise.all([
        ambulancesService.getMyActive(),
        incidentsService.list({ limit: 50 }),
        hospitalsService.listCapabilities(),
      ]);
      setAmbulance(amb);
      setCapabilities(capCatalog);

      let matchedDetail: IncidentDetail | null = null;
      for (const inc of incList) {
        if (inc.status === 'CLOSED' || inc.status === 'CANCELLED') continue;
        try {
          const detail = await incidentsService.getById(inc.id);
          if (detail.activePrimaryAssignment?.ambulanceId === amb.id) {
            matchedDetail = detail;
            break;
          }
        } catch {
          // Skip incidents outside crew scope
        }
      }
      setActiveIncident(matchedDetail);
      if (matchedDetail?.selectedHospitalId) {
        const dest = await hospitalsService
          .getById(matchedDetail.selectedHospitalId)
          .catch(() => null);
        setConfirmedHospital(dest);
      } else {
        setConfirmedHospital(null);
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, 'No active ambulance assignment found'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!ambulance?.id) return;
    const socket = getRescueChainSocket();
    const room = `ambulance:${ambulance.id}`;

    const handleConnect = () => {
      setSocketConnected(true);
      socket.emit('room:join', { room });
      void loadData();
    };
    const handleDisconnect = () => setSocketConnected(false);
    const handleUpdate = () => {
      setNotice('Assignment updated.');
      void loadData();
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('ambulance:assigned', handleUpdate);
    socket.on('assignment:status_changed', handleUpdate);
    socket.on('incident:status_changed', handleUpdate);
    socket.on('destination:selected', handleUpdate);

    if (socket.connected) {
      handleConnect();
    } else {
      socket.connect();
    }

    return () => {
      socket.emit('room:leave', { room });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('ambulance:assigned', handleUpdate);
      socket.off('assignment:status_changed', handleUpdate);
      socket.off('incident:status_changed', handleUpdate);
      socket.off('destination:selected', handleUpdate);
    };
  }, [ambulance?.id, loadData]);

  const activeAssignment = activeIncident?.activePrimaryAssignment ?? null;
  const nextMilestones = activeAssignment
    ? ALLOWED_NEXT_MILESTONES[activeAssignment.status] ?? []
    : [];

  const canAuthorClinical = Boolean(
    user?.canAuthorClinicalRequirements && user.roles.includes('MEDICAL_STAFF'),
  );

  const handleMilestoneClick = async (nextStatus: string) => {
    if (!activeAssignment) return;
    setMilestoneLoading(nextStatus);
    setError(null);
    setNotice(null);
    try {
      await incidentsService.updateAssignmentStatus(activeAssignment.id, nextStatus);
      setNotice(`Status updated to ${MILESTONE_LABELS[nextStatus] ?? nextStatus}.`);
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, `Failed to update status to ${nextStatus}`));
    } finally {
      setMilestoneLoading(null);
    }
  };

  const handleSubmitClinical = async () => {
    if (!activeIncident) return;
    setError(null);
    setNotice(null);
    try {
      await incidentsService.submitClinicalRequirements(activeIncident.id, {
        consciousnessLevel,
        airwayConcern,
        oxygenRequired,
        ventilatorLikelyNeeded,
        stabilizationNotes: notes || undefined,
        requiredCapabilities: selectedCapabilityIds.map((capabilityId) => ({
          capabilityId,
          priority: 'MANDATORY',
        })),
      });
      setNotice('Care requirements recorded. Now run "Find Nearby Hospitals" below to match capabilities.');
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to submit clinical requirements'));
    }
  };

  const handleFindHospitals = async () => {
    if (!activeIncident || !ambulance) return;
    const originLat = ambulance.currentLocation?.latitude ?? activeIncident.latitude;
    const originLng = ambulance.currentLocation?.longitude ?? activeIncident.longitude;

    setFinderLoading(true);
    setError(null);
    try {
      const [rec, osm] = await Promise.all([
        incidentsService.runRecommendations(activeIncident.id, searchRadiusMeters).catch(() => null),
        hospitalsService
          .discoverOsmNearby(originLat, originLng, searchRadiusMeters)
          .catch(() => null),
      ]);
      setRecommendation(rec);
      setOsmResult(osm);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to discover nearby hospitals'));
    } finally {
      setFinderLoading(false);
    }
  };

  const handleSelectHospital = async (item: RankedRecommendationItem) => {
    if (!activeIncident) return;
    setSelectingHospitalId(item.hospital.id);
    setError(null);
    setNotice(null);
    try {
      await incidentsService.selectDestination(activeIncident.id, {
        hospitalId: item.hospital.id,
        rationale: `Selected by ambulance crew (${item.inclusionOrExclusionReason})`,
        overrideAcknowledged: item.requiresPhoneVerification,
        ...(item.requiresPhoneVerification
          ? { overrideJustification: 'Crew selection pending phone confirmation of live readiness.' }
          : {}),
      });
      setNotice(`Destination set to ${item.hospital.name}. Confirm readiness by phone before handover.`);
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to select destination hospital'));
    } finally {
      setSelectingHospitalId(null);
    }
  };

  const rankedItems = useMemo<RankedRecommendationItem[]>(() => {
    if (!recommendation) return [];
    return [
      ...recommendation.verifiedReady,
      ...recommendation.conditionallyReady,
      ...recommendation.unverifiedOrStale,
      ...recommendation.notReady,
      ...recommendation.excluded,
    ];
  }, [recommendation]);

  const mapHospitals = useMemo<HospitalSummary[]>(() => {
    const out: HospitalSummary[] = [];
    if (confirmedHospital) out.push(confirmedHospital);
    for (const item of rankedItems) {
      if (!out.some((h) => h.id === item.hospital.id)) {
        out.push(item.hospital);
      }
    }
    if (osmResult?.hospitals?.length) {
      for (const oh of osmResult.hospitals.slice(0, 15)) {
        out.push({
          id: `osm:${oh.osmId}`,
          code: oh.osmId,
          name: oh.name,
          facilityType: oh.healthcareType ?? 'hospital',
          city: oh.address,
          state: 'OpenStreetMap',
          latitude: oh.latitude,
          longitude: oh.longitude,
          emergencyPhone: oh.phone ?? 'Not verified',
          traumaLevel: 'Not verified',
          is24x7: oh.openingHours === '24/7',
          isActive: true,
          isSimulated: false,
        });
      }
    }
    return out;
  }, [confirmedHospital, rankedItems, osmResult]);

  if (loading) return <LoadingState message="Loading assigned ambulance..." />;
  if (error && !ambulance) return <ErrorState message={error} onRetry={() => void loadData()} />;
  if (!ambulance) {
    return (
      <EmptyState
        title="No active ambulance shift"
        description="Contact the Control Room to roster your account onto an active ambulance."
      />
    );
  }

  return (
    <Stack spacing={5} maxW="3xl" mx="auto">
      {error && <ErrorState message={error} onRetry={() => void loadData()} />}
      {notice && (
        <Box p={3} bg="green.50" borderWidth="1px" borderColor="green.200" borderRadius="md">
          <Text fontSize="sm" color="green.800">{notice}</Text>
        </Box>
      )}

      {/* Unit Header */}
      <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
        <HStack justify="space-between" wrap="wrap" gap={2}>
          <Box>
            <Heading size="sm">
              {ambulance.callSign} ({ambulance.ambulanceType})
            </Heading>
            <Text fontSize="xs" color="gray.600">Vehicle: {ambulance.vehicleNumber}</Text>
          </Box>
          <HStack spacing={2}>
            <Badge colorScheme={socketConnected ? 'green' : 'gray'} display="inline-flex" alignItems="center" gap={1}>
              <Icon as={socketConnected ? Wifi : WifiOff} boxSize={3} />
              {socketConnected ? 'LIVE' : 'OFFLINE'}
            </Badge>
            <StatusBadge status={ambulance.status} />
            <Button size="xs" variant="outline" leftIcon={<RefreshCw size={12} />} onClick={() => void loadData()}>
              Refresh
            </Button>
          </HStack>
        </HStack>
      </Box>

      {/* Live GPS Sharing */}
      <AmbulanceGpsTracker ambulanceId={ambulance.id} callSign={ambulance.callSign} />

      {/* Active Assignment & Navigation Map */}
      <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
        <Heading size="sm" mb={3}>Active Assignment & Status Actions</Heading>
        {!activeIncident || !activeAssignment ? (
          <EmptyState
            title="No assigned incident"
            description="When the Control Room dispatches your unit, the accident location and hospital finder will appear here."
          />
        ) : (
          <Stack spacing={4}>
            <HStack justify="space-between" wrap="wrap">
              <Text fontWeight="semibold">
                {activeIncident.incidentCode} — {activeIncident.incidentType.replace(/_/g, ' ')}
              </Text>
              <HStack>
                <StatusBadge status={activeIncident.severityLevel} />
                <StatusBadge status={activeAssignment.status} />
              </HStack>
            </HStack>

            <Box p={3} bg="gray.50" borderRadius="lg" borderWidth="1px">
              <Text fontSize="xs" fontWeight="bold" color="gray.500" textTransform="uppercase">Accident Scene</Text>
              <Text fontSize="sm" color="gray.900" mt={0.5}>{activeIncident.addressSummary}</Text>
              <Text fontSize="xs" color="gray.500">
                Coords: {activeIncident.latitude.toFixed(5)}, {activeIncident.longitude.toFixed(5)}
              </Text>
            </Box>

            <Box
              p={3}
              bg={confirmedHospital ? 'teal.50' : 'orange.50'}
              borderRadius="lg"
              borderWidth="1px"
              borderColor={confirmedHospital ? 'teal.200' : 'orange.200'}
            >
              <Text fontSize="xs" fontWeight="bold" color="gray.700" textTransform="uppercase">
                Selected Destination Hospital
              </Text>
              {confirmedHospital ? (
                <Stack spacing={1.5} mt={1}>
                  <Text fontSize="sm" fontWeight="bold" color="teal.900">
                    {confirmedHospital.name} ({confirmedHospital.traumaLevel})
                  </Text>
                  <Text fontSize="xs" color="gray.700">
                    {confirmedHospital.city}, {confirmedHospital.state} · Phone: {confirmedHospital.emergencyPhone}
                  </Text>
                  <Button
                    as="a"
                    href={`https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${
                      ambulance.currentLocation
                        ? `${ambulance.currentLocation.latitude},${ambulance.currentLocation.longitude}`
                        : `${activeIncident.latitude},${activeIncident.longitude}`
                    };${confirmedHospital.latitude},${confirmedHospital.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    size="xs"
                    colorScheme="teal"
                    alignSelf="flex-start"
                    rightIcon={<ExternalLink size={12} />}
                  >
                    Open Route Navigation
                  </Button>
                </Stack>
              ) : (
                <Text fontSize="sm" fontWeight="medium" color="gray.900" mt={0.5}>
                  No destination selected yet — use the Hospital Finder below after reaching the scene.
                </Text>
              )}
            </Box>

            <Box borderRadius="lg" overflow="hidden" borderWidth="1px" borderColor="gray.200">
              <ControlRoomLeafletMap
                ambulances={[ambulance]}
                incidents={[activeIncident]}
                hospitals={mapHospitals}
                selectedIncidentId={activeIncident.id}
                assignedAmbulanceId={ambulance.id}
                confirmedHospitalId={confirmedHospital?.id ?? null}
                showHospitals={mapHospitals.length > 0}
                focusTarget={{
                  latitude: ambulance.currentLocation?.latitude ?? activeIncident.latitude,
                  longitude: ambulance.currentLocation?.longitude ?? activeIncident.longitude,
                  zoom: 12,
                  nonce: 1,
                }}
                height="280px"
              />
            </Box>

            {nextMilestones.length > 0 ? (
              <Stack spacing={2}>
                <Text fontSize="xs" fontWeight="semibold" color="gray.600">
                  Update Assignment Status
                </Text>
                {nextMilestones.map((status) => (
                  <Button
                    key={status}
                    colorScheme="blue"
                    size="md"
                    w="full"
                    leftIcon={<CheckCircle2 size={16} />}
                    isLoading={milestoneLoading === status}
                    isDisabled={milestoneLoading !== null && milestoneLoading !== status}
                    onClick={() => void handleMilestoneClick(status)}
                  >
                    {MILESTONE_LABELS[status] ?? status}
                  </Button>
                ))}
              </Stack>
            ) : (
              <Text fontSize="xs" color="gray.500">
                No further status transitions available from <strong>{activeAssignment.status}</strong>.
              </Text>
            )}
          </Stack>
        )}
      </Box>

      {/* Patient Care Requirements (Medical Staff only) */}
      {activeIncident && (
        <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
          <Heading size="sm" mb={2}>Patient Care Requirements</Heading>
          {!canAuthorClinical ? (
            <Text fontSize="sm" color="gray.600">
              Restricted to authorised <strong>MEDICAL_STAFF</strong> assigned to this incident.
              RescueChain never automatically diagnoses patients.
            </Text>
          ) : (
            <Stack spacing={4}>
              <FormControl>
                <FormLabel fontSize="xs">Consciousness Level (AVPU)</FormLabel>
                <Select
                  size="sm"
                  value={consciousnessLevel}
                  onChange={(e) =>
                    setConsciousnessLevel(
                      e.target.value as 'ALERT' | 'VERBAL' | 'PAIN' | 'UNRESPONSIVE' | 'UNKNOWN',
                    )
                  }
                >
                  <option value="ALERT">ALERT</option>
                  <option value="VERBAL">VERBAL</option>
                  <option value="PAIN">PAIN</option>
                  <option value="UNRESPONSIVE">UNRESPONSIVE</option>
                  <option value="UNKNOWN">UNKNOWN</option>
                </Select>
              </FormControl>
              <HStack wrap="wrap" spacing={4}>
                <Checkbox isChecked={airwayConcern} onChange={(e) => setAirwayConcern(e.target.checked)}>Airway concern</Checkbox>
                <Checkbox isChecked={oxygenRequired} onChange={(e) => setOxygenRequired(e.target.checked)}>Oxygen required</Checkbox>
                <Checkbox isChecked={ventilatorLikelyNeeded} onChange={(e) => setVentilatorLikelyNeeded(e.target.checked)}>Ventilator likely needed</Checkbox>
              </HStack>
              <Box>
                <Text fontSize="xs" fontWeight="semibold" mb={2}>Required Specialties & Facilities</Text>
                <HStack wrap="wrap" spacing={3}>
                  {capabilities.map((cap) => (
                    <Checkbox
                      key={cap.id}
                      isChecked={selectedCapabilityIds.includes(cap.id)}
                      onChange={(e) =>
                        setSelectedCapabilityIds((prev) =>
                          e.target.checked ? [...prev, cap.id] : prev.filter((id) => id !== cap.id),
                        )
                      }
                    >
                      {cap.name}
                    </Checkbox>
                  ))}
                </HStack>
              </Box>
              <FormControl>
                <FormLabel fontSize="xs">Stabilisation / Handover Notes</FormLabel>
                <Textarea size="sm" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Brief operational notes" />
              </FormControl>
              <Button colorScheme="blue" size="sm" alignSelf="flex-start" onClick={() => void handleSubmitClinical()}>
                Save Care Requirements
              </Button>
            </Stack>
          )}
        </Box>
      )}

      {/* Nearby Hospital Finder (Owned by Ambulance Crew) */}
      {activeIncident && (
        <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
          <HStack justify="space-between" wrap="wrap" gap={2} mb={3}>
            <HStack spacing={2}>
              <Icon as={Building2} boxSize={5} color="blue.700" />
              <Heading size="sm">Nearby Hospital Finder</Heading>
            </HStack>
            <HStack spacing={2}>
              <Select
                size="xs"
                w="110px"
                value={searchRadiusMeters}
                onChange={(e) => setSearchRadiusMeters(Number(e.target.value))}
                aria-label="Hospital search radius"
              >
                <option value={10000}>10 km</option>
                <option value={20000}>20 km</option>
                <option value={30000}>30 km</option>
              </Select>
              <Button
                size="xs"
                colorScheme="blue"
                isLoading={finderLoading}
                onClick={() => void handleFindHospitals()}
              >
                Find Nearby Hospitals
              </Button>
            </HStack>
          </HStack>

          <Text fontSize="xs" color="gray.600" mb={3}>
            Hospitals are ranked by recorded capability match first, then road ETA. OpenStreetMap
            and directory data are discovery sources only — live beds, doctors on duty, and
            acceptance are <strong>Not verified</strong> until confirmed by phone.
          </Text>

          {recommendation && (
            <Stack spacing={2.5} mb={4}>
              <Text fontSize="xs" fontWeight="bold" color="gray.700" textTransform="uppercase">
                Verified Directory Matches ({rankedItems.length})
              </Text>
              {!recommendation.osrmAvailable && (
                <Text fontSize="xs" color="orange.700">
                  OSRM road routing unavailable — straight-line distances shown (no fabricated road ETA).
                </Text>
              )}
              {rankedItems.map((item) => (
                <Box
                  key={item.hospital.id}
                  p={3}
                  borderRadius="lg"
                  borderWidth="1px"
                  borderColor={
                    confirmedHospital?.id === item.hospital.id ? 'teal.400' : 'gray.200'
                  }
                  bg={confirmedHospital?.id === item.hospital.id ? 'teal.50' : 'gray.50'}
                >
                  <HStack justify="space-between" align="start" wrap="wrap" gap={2}>
                    <Box>
                      <HStack spacing={1.5} wrap="wrap">
                        <Text fontSize="sm" fontWeight="bold">
                          {item.rankPosition !== null ? `#${item.rankPosition} ` : ''}
                          {item.hospital.name}
                        </Text>
                        <SimulatedTag isSimulated={item.hospital.isSimulated} />
                      </HStack>
                      <Text fontSize="xs" color="gray.600">
                        Trauma: {item.hospital.traumaLevel} · Capabilities matched: {item.mandatoryMatchedCount}/{item.mandatoryTotalCount} · Phone: {item.hospital.emergencyPhone}
                      </Text>
                    </Box>
                    <Badge colorScheme={item.verificationFreshness === 'FRESH' ? 'green' : 'orange'}>
                      {item.verificationFreshness === 'FRESH' ? 'Verified' : 'Not verified'}
                    </Badge>
                  </HStack>
                  <HStack spacing={3} mt={1.5} fontSize="xs" color="gray.700" wrap="wrap">
                    <span>Straight-line: {formatDistance(item.straightLineDistanceMeters)}</span>
                    <span>Road ETA: {formatDuration(item.roadDurationSeconds)}</span>
                  </HStack>
                  <Text fontSize="xs" color="gray.600" mt={1}>
                    {item.inclusionOrExclusionReason}
                  </Text>
                  <Button
                    mt={2}
                    size="xs"
                    colorScheme="teal"
                    isDisabled={confirmedHospital?.id === item.hospital.id}
                    isLoading={selectingHospitalId === item.hospital.id}
                    onClick={() => void handleSelectHospital(item)}
                  >
                    {confirmedHospital?.id === item.hospital.id
                      ? 'Selected Destination'
                      : 'Select as Destination'}
                  </Button>
                </Box>
              ))}
            </Stack>
          )}

          {osmResult && (
            <>
              <Divider my={3} />
              <Stack spacing={2}>
                <Text fontSize="xs" fontWeight="bold" color="gray.700" textTransform="uppercase">
                  OpenStreetMap Discovery ({osmResult.hospitals.length})
                </Text>
                <Text fontSize="0.68rem" color="gray.500">
                  {osmResult.attribution} · {osmResult.cached ? 'Cached' : 'Live'}
                </Text>
                {osmResult.hospitals.length === 0 ? (
                  <Text fontSize="xs" color="gray.600">
                    {osmResult.error ?? 'No mapped hospitals found in this radius.'}
                  </Text>
                ) : (
                  osmResult.hospitals.slice(0, 12).map((oh) => (
                    <Box key={oh.osmId} p={2.5} borderRadius="md" borderWidth="1px" borderColor="gray.200">
                      <HStack justify="space-between" align="start" wrap="wrap" gap={1}>
                        <Text fontSize="xs" fontWeight="bold">{oh.name}</Text>
                        <Badge colorScheme="gray" fontSize="0.58rem">Not verified</Badge>
                      </HStack>
                      <Text fontSize="0.7rem" color="gray.600">{oh.address}</Text>
                      <HStack spacing={3} mt={1} fontSize="0.68rem" color="gray.700" wrap="wrap">
                        <span>Straight-line: {formatDistance(oh.straightLineDistanceMeters)}</span>
                        <span>Phone: {oh.phone ?? 'Not verified'}</span>
                      </HStack>
                      <Text fontSize="0.65rem" color="gray.500" mt={0.5}>
                        Specialties: {oh.specialties.length > 0 ? oh.specialties.join(', ') : 'Not verified'}
                      </Text>
                    </Box>
                  ))
                )}
              </Stack>
            </>
          )}
        </Box>
      )}
    </Stack>
  );
}
