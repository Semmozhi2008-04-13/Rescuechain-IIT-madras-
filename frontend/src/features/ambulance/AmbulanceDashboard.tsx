'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Select,
  Stack,
  Text,
  Textarea,
} from '@chakra-ui/react';
import { useAuth } from '@/components/AuthContext';
import {
  EmptyState,
  ErrorState,
  LoadingState,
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
  type IncidentSummary,
} from '@/lib/services/contracts';

const MILESTONE_BUTTONS = [
  'ACCEPTED',
  'EN_ROUTE_TO_SCENE',
  'ON_SCENE',
  'TRANSPORTING',
  'ARRIVED_AT_HOSPITAL',
  'HANDOVER_COMPLETE',
] as const;

export function AmbulanceDashboard() {
  const { user } = useAuth();
  const [ambulance, setAmbulance] = useState<AmbulanceWithLocation | null>(null);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilityCatalogItem[]>([]);
  const [selectedCapabilityIds, setSelectedCapabilityIds] = useState<string[]>([]);
  const [consciousnessLevel, setConsciousnessLevel] = useState<
    'ALERT' | 'VERBAL' | 'PAIN' | 'UNRESPONSIVE' | 'UNKNOWN'
  >('UNKNOWN');
  const [airwayConcern, setAirwayConcern] = useState(false);
  const [oxygenRequired, setOxygenRequired] = useState(false);
  const [ventilatorLikelyNeeded, setVentilatorLikelyNeeded] = useState(false);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [amb, incList, capCatalog] = await Promise.all([
        ambulancesService.getMyActive(),
        incidentsService.list(),
        hospitalsService.listCapabilities(),
      ]);
      setAmbulance(amb);
      setIncidents(incList);
      setCapabilities(capCatalog);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'No active ambulance assignment found'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeIncident = incidents[0] ?? null;
  const canAuthorClinical = Boolean(user?.canAuthorClinicalRequirements && user.roles.includes('MEDICAL_STAFF'));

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
      setNotice('Clinical requirements version submitted successfully.');
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to submit clinical requirements'));
    }
  };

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
    <Stack spacing={6}>
      {error && <ErrorState message={error} onRetry={() => void loadData()} />}
      {notice && (
        <Box p={3} bg="green.50" borderWidth="1px" borderColor="green.200" borderRadius="md">
          <Text fontSize="sm" color="green.800">
            {notice}
          </Text>
        </Box>
      )}

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
        <HStack justify="space-between" wrap="wrap" gap={2}>
          <Box>
            <Heading size="sm">
              {ambulance.callSign} ({ambulance.ambulanceType})
            </Heading>
            <Text fontSize="xs" color="gray.600">
              Vehicle: {ambulance.vehicleNumber}
            </Text>
          </Box>
          <StatusBadge status={ambulance.status} />
        </HStack>
      </Box>

      <AmbulanceGpsTracker ambulanceId={ambulance.id} callSign={ambulance.callSign} />

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
        <Heading size="sm" mb={3}>
          Assigned Incident & Status Milestones
        </Heading>
        {!activeIncident ? (
          <EmptyState
            title="No assigned incident"
            description="When the Control Room assigns your unit to an incident, details will appear here."
          />
        ) : (
          <Stack spacing={3}>
            <HStack justify="space-between" wrap="wrap">
              <Text fontWeight="semibold">
                {activeIncident.incidentCode} — {activeIncident.incidentType}
              </Text>
              <HStack>
                <StatusBadge status={activeIncident.severityLevel} />
                <StatusBadge status={activeIncident.status} />
              </HStack>
            </HStack>
            <Text fontSize="sm" color="gray.700">
              Scene: {activeIncident.addressSummary} ({activeIncident.latitude.toFixed(5)},{' '}
              {activeIncident.longitude.toFixed(5)})
            </Text>
            <Text fontSize="xs" color="gray.500">
              Milestone updates are recorded via the backend assignment lifecycle API:
            </Text>
            <HStack wrap="wrap" spacing={2}>
              {MILESTONE_BUTTONS.map((m) => (
                <Badge key={m} variant="outline" colorScheme="blue" p={1.5}>
                  {m}
                </Badge>
              ))}
            </HStack>
          </Stack>
        )}
      </Box>

      {activeIncident && (
        <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
          <Heading size="sm" mb={2}>
            Clinical Requirements Submission
          </Heading>
          {!canAuthorClinical ? (
            <Text fontSize="sm" color="gray.600">
              Restricted to authorised <strong>MEDICAL_STAFF</strong> assigned to this incident.
              RescueChain never automatically diagnoses patients.
            </Text>
          ) : (
            <Stack spacing={4}>
              <Text fontSize="xs" color="gray.600">
                Enter patient-specific stabilisation needs and mandatory treatment capabilities. Each
                submission creates a new immutable version.
              </Text>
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
                <Checkbox isChecked={airwayConcern} onChange={(e) => setAirwayConcern(e.target.checked)}>
                  Airway concern
                </Checkbox>
                <Checkbox isChecked={oxygenRequired} onChange={(e) => setOxygenRequired(e.target.checked)}>
                  Oxygen required
                </Checkbox>
                <Checkbox
                  isChecked={ventilatorLikelyNeeded}
                  onChange={(e) => setVentilatorLikelyNeeded(e.target.checked)}
                >
                  Ventilator likely needed
                </Checkbox>
              </HStack>
              <Box>
                <Text fontSize="xs" fontWeight="semibold" mb={2}>
                  Mandatory Treatment Capabilities
                </Text>
                <HStack wrap="wrap" spacing={3}>
                  {capabilities.map((cap) => (
                    <Checkbox
                      key={cap.id}
                      isChecked={selectedCapabilityIds.includes(cap.id)}
                      onChange={(e) =>
                        setSelectedCapabilityIds((prev) =>
                          e.target.checked
                            ? [...prev, cap.id]
                            : prev.filter((id) => id !== cap.id),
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
                <Textarea
                  size="sm"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Brief operational notes (minimum necessary patient data)"
                />
              </FormControl>
              <Button colorScheme="blue" size="sm" alignSelf="flex-start" onClick={() => void handleSubmitClinical()}>
                Submit Clinical Requirements
              </Button>
            </Stack>
          )}
        </Box>
      )}
    </Stack>
  );
}
