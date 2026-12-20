'use client';

import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Box,
  Button,
  FormControl,
  FormErrorMessage,
  FormLabel,
  Grid,
  Heading,
  HStack,
  Input,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tbody,
  Td,
  Text,
  Th,
  Thead,
  Tr,
} from '@chakra-ui/react';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SimulatedTag,
  StatusBadge,
} from '@/components/StateViews';
import { ControlRoomLiveMapPanel } from '@/features/control-room/ControlRoomLiveMapPanel';
import type { AmbulanceWithLocation } from '@/lib/gpsTypes';
import { ambulancesService, incidentsService } from '@/lib/services/apiServices';
import { extractApiErrorMessage, type IncidentSummary } from '@/lib/services/contracts';

const createIncidentSchema = z.object({
  incidentType: z.string().trim().min(2, 'Type is required'),
  severityLevel: z.enum(['CRITICAL', 'HIGH', 'MODERATE', 'LOW']),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  addressSummary: z.string().trim().min(3, 'Address summary is required'),
  patientCount: z.coerce.number().int().min(1).max(200),
});

type CreateIncidentFormValues = z.infer<typeof createIncidentSchema>;

export function ControlRoomDashboard() {
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [availableAmbulances, setAvailableAmbulances] = useState<AmbulanceWithLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [selectedAmbulanceByIncident, setSelectedAmbulanceByIncident] = useState<Record<string, string>>({});

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateIncidentFormValues>({
    resolver: zodResolver(createIncidentSchema),
    defaultValues: {
      incidentType: 'ROAD_TRAFFIC_ACCIDENT',
      severityLevel: 'CRITICAL',
      latitude: 12.9716,
      longitude: 77.5946,
      patientCount: 1,
    },
  });

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [incList, availList] = await Promise.all([
        incidentsService.list(),
        ambulancesService.listAvailable(),
      ]);
      setIncidents(incList);
      setAvailableAmbulances(availList);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to load control room data'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const onCreateIncident = async (values: CreateIncidentFormValues) => {
    setActionMessage(null);
    setError(null);
    try {
      const created = await incidentsService.create({ ...values, isSimulated: true });
      setActionMessage(`Created incident ${created.incidentCode}.`);
      reset();
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to create incident'));
    }
  };

  const handleAssign = async (incidentId: string) => {
    const ambulanceId = selectedAmbulanceByIncident[incidentId];
    if (!ambulanceId) return;
    setError(null);
    setActionMessage(null);
    try {
      await incidentsService.assignAmbulance(incidentId, ambulanceId);
      setActionMessage('Ambulance assigned successfully.');
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to assign ambulance'));
    }
  };

  if (loading) return <LoadingState message="Loading control room operations..." />;

  return (
    <Stack spacing={6}>
      {error && <ErrorState message={error} onRetry={() => void loadData()} />}
      {actionMessage && (
        <Box p={3} bg="green.50" borderWidth="1px" borderColor="green.200" borderRadius="md">
          <Text fontSize="sm" color="green.800">
            {actionMessage}
          </Text>
        </Box>
      )}

      <SimpleGrid columns={{ base: 1, md: 3 }} spacing={4}>
        <Box bg="white" p={4} borderRadius="lg" borderWidth="1px">
          <Text fontSize="xs" color="gray.500">
            Total Incidents
          </Text>
          <Heading size="lg">{incidents.length}</Heading>
        </Box>
        <Box bg="white" p={4} borderRadius="lg" borderWidth="1px">
          <Text fontSize="xs" color="gray.500">
            Active Unclosed
          </Text>
          <Heading size="lg">
            {incidents.filter((i) => i.status !== 'CLOSED' && i.status !== 'CANCELLED').length}
          </Heading>
        </Box>
        <Box bg="white" p={4} borderRadius="lg" borderWidth="1px">
          <Text fontSize="xs" color="gray.500">
            Available Ambulances
          </Text>
          <Heading size="lg">{availableAmbulances.length}</Heading>
        </Box>
      </SimpleGrid>

      <Grid templateColumns={{ base: '1fr', lg: '2fr 1fr' }} gap={6}>
        <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
          <ControlRoomLiveMapPanel />
        </Box>

        <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
          <Heading size="sm" mb={4}>
            Create Emergency Incident
          </Heading>
          <form onSubmit={handleSubmit(onCreateIncident)} noValidate>
            <Stack spacing={3}>
              <FormControl isInvalid={Boolean(errors.incidentType)}>
                <FormLabel fontSize="xs">Incident Type</FormLabel>
                <Input size="sm" {...register('incidentType')} />
                <FormErrorMessage>{errors.incidentType?.message}</FormErrorMessage>
              </FormControl>

              <FormControl isInvalid={Boolean(errors.severityLevel)}>
                <FormLabel fontSize="xs">Severity</FormLabel>
                <Select size="sm" {...register('severityLevel')}>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MODERATE">MODERATE</option>
                  <option value="LOW">LOW</option>
                </Select>
              </FormControl>

              <FormControl isInvalid={Boolean(errors.addressSummary)}>
                <FormLabel fontSize="xs">Scene Location Summary</FormLabel>
                <Input size="sm" placeholder="Landmark / road description" {...register('addressSummary')} />
                <FormErrorMessage>{errors.addressSummary?.message}</FormErrorMessage>
              </FormControl>

              <HStack spacing={2}>
                <FormControl isInvalid={Boolean(errors.latitude)}>
                  <FormLabel fontSize="xs">Latitude</FormLabel>
                  <Input size="sm" type="number" step="any" {...register('latitude')} />
                </FormControl>
                <FormControl isInvalid={Boolean(errors.longitude)}>
                  <FormLabel fontSize="xs">Longitude</FormLabel>
                  <Input size="sm" type="number" step="any" {...register('longitude')} />
                </FormControl>
              </HStack>

              <FormControl isInvalid={Boolean(errors.patientCount)}>
                <FormLabel fontSize="xs">Patient Count</FormLabel>
                <Input size="sm" type="number" min={1} {...register('patientCount')} />
              </FormControl>

              <Button type="submit" colorScheme="blue" size="sm" isLoading={isSubmitting}>
                Create Incident
              </Button>
            </Stack>
          </form>
        </Box>
      </Grid>

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px" overflowX="auto">
        <Heading size="sm" mb={4}>
          Incidents & Ambulance Assignment
        </Heading>
        {incidents.length === 0 ? (
          <EmptyState
            title="No incidents recorded"
            description="Create an emergency incident above to begin ambulance dispatch and coordination."
          />
        ) : (
          <Table size="sm">
            <Thead>
              <Tr>
                <Th>Code</Th>
                <Th>Type</Th>
                <Th>Severity</Th>
                <Th>Status</Th>
                <Th>Location</Th>
                <Th>Assign Available Ambulance</Th>
              </Tr>
            </Thead>
            <Tbody>
              {incidents.map((inc) => (
                <Tr key={inc.id}>
                  <Td fontWeight="semibold">
                    <HStack spacing={1}>
                      <span>{inc.incidentCode}</span>
                      <SimulatedTag isSimulated={inc.isSimulated} />
                    </HStack>
                  </Td>
                  <Td>{inc.incidentType}</Td>
                  <Td>
                    <StatusBadge status={inc.severityLevel} />
                  </Td>
                  <Td>
                    <StatusBadge status={inc.status} />
                  </Td>
                  <Td>{inc.addressSummary}</Td>
                  <Td>
                    {inc.status === 'REPORTED' && availableAmbulances.length > 0 ? (
                      <HStack spacing={2}>
                        <Select
                          size="xs"
                          placeholder="Select unit"
                          value={selectedAmbulanceByIncident[inc.id] ?? ''}
                          onChange={(e) =>
                            setSelectedAmbulanceByIncident((prev) => ({
                              ...prev,
                              [inc.id]: e.target.value,
                            }))
                          }
                        >
                          {availableAmbulances.map((amb) => (
                            <option key={amb.id} value={amb.id}>
                              {amb.callSign} ({amb.ambulanceType})
                            </option>
                          ))}
                        </Select>
                        <Button
                          size="xs"
                          colorScheme="blue"
                          isDisabled={!selectedAmbulanceByIncident[inc.id]}
                          onClick={() => void handleAssign(inc.id)}
                        >
                          Assign
                        </Button>
                      </HStack>
                    ) : (
                      <Text fontSize="xs" color="gray.500">
                        {inc.status === 'REPORTED' ? 'No available units' : '—'}
                      </Text>
                    )}
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        )}
      </Box>
    </Stack>
  );
}
