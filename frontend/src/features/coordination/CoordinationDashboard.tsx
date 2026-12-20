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
  Input,
  Select,
  Stack,
  Table,
  Tbody,
  Td,
  Text,
  Textarea,
  Th,
  Thead,
  Tr,
} from '@chakra-ui/react';
import {
  DisclaimerBanner,
  EmptyState,
  ErrorState,
  LoadingState,
  SimulatedTag,
  StatusBadge,
} from '@/components/StateViews';
import {
  hospitalsService,
  incidentsService,
  referralsService,
} from '@/lib/services/apiServices';
import {
  extractApiErrorMessage,
  type HospitalSummary,
  type IncidentSummary,
  type RankedRecommendationItem,
  type RecommendationRunResult,
  type ReferralRecord,
  type VerificationRecord,
} from '@/lib/services/contracts';

function RecommendationSection({
  title,
  items,
  colorScheme,
}: {
  title: string;
  items: RankedRecommendationItem[];
  colorScheme: string;
}) {
  if (items.length === 0) return null;
  return (
    <Box bg="white" p={4} borderRadius="lg" borderWidth="1px" overflowX="auto">
      <HStack mb={3}>
        <Heading size="xs">{title}</Heading>
        <Badge colorScheme={colorScheme}>{items.length}</Badge>
      </HStack>
      <Table size="xs">
        <Thead>
          <Tr>
            <Th>Rank</Th>
            <Th>Hospital</Th>
            <Th>Straight-Line</Th>
            <Th>OSRM Road ETA</Th>
            <Th>Readiness</Th>
            <Th>Reason</Th>
          </Tr>
        </Thead>
        <Tbody>
          {items.map((item) => (
            <Tr key={item.hospital.id}>
              <Td>{item.rankPosition ?? '—'}</Td>
              <Td fontWeight="semibold">
                <HStack spacing={1}>
                  <span>{item.hospital.name}</span>
                  <SimulatedTag isSimulated={item.hospital.isSimulated} />
                </HStack>
              </Td>
              <Td>{(item.straightLineDistanceMeters / 1000).toFixed(2)} km</Td>
              <Td>
                {item.roadDurationSeconds !== null
                  ? `${Math.round(item.roadDurationSeconds / 60)} min (non-traffic)`
                  : 'OSRM unavailable'}
              </Td>
              <Td>
                <HStack spacing={1}>
                  <StatusBadge status={item.verificationFreshness} />
                  {item.verificationResponseStatus && (
                    <StatusBadge status={item.verificationResponseStatus} />
                  )}
                </HStack>
              </Td>
              <Td maxW="280px" fontSize="xs">
                {item.inclusionOrExclusionReason}
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </Box>
  );
}

export function CoordinationDashboard() {
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [hospitals, setHospitals] = useState<HospitalSummary[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('');
  const [recommendations, setRecommendations] = useState<RecommendationRunResult | null>(null);
  const [verifications, setVerifications] = useState<VerificationRecord[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);

  // Verification form
  const [verHospitalId, setVerHospitalId] = useState('');
  const [verContactName, setVerContactName] = useState('');
  const [verPhone, setVerPhone] = useState('');
  const [verStatus, setVerStatus] = useState<
    'CONFIRMED_READY' | 'CONDITIONALLY_READY' | 'NOT_READY' | 'UNREACHABLE' | 'PENDING_CALLBACK'
  >('CONFIRMED_READY');
  const [verNotes, setVerNotes] = useState('');
  const [verSimulated, setVerSimulated] = useState(true);

  // Destination selection form
  const [destHospitalId, setDestHospitalId] = useState('');
  const [destRationale, setDestRationale] = useState('');
  const [overrideAck, setOverrideAck] = useState(false);
  const [overrideJust, setOverrideJust] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    setError(null);
    try {
      const [incList, hospList] = await Promise.all([
        incidentsService.list(),
        hospitalsService.list(),
      ]);
      setIncidents(incList);
      setHospitals(hospList);
      if (incList.length > 0 && !selectedIncidentId) {
        setSelectedIncidentId(incList[0].id);
      }
      if (hospList.length > 0 && !verHospitalId) {
        setVerHospitalId(hospList[0].id);
        setDestHospitalId(hospList[0].id);
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Unable to load coordination data'));
    } finally {
      setLoading(false);
    }
  }, [selectedIncidentId, verHospitalId]);

  const loadIncidentContext = useCallback(async (incidentId: string) => {
    if (!incidentId) return;
    try {
      const [verList, refList] = await Promise.all([
        incidentsService.getVerifications(incidentId),
        referralsService.list({ incidentId }),
      ]);
      setVerifications(verList);
      setReferrals(refList);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Unable to load incident verifications/referrals'));
    }
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  useEffect(() => {
    if (selectedIncidentId) {
      void loadIncidentContext(selectedIncidentId);
    }
  }, [selectedIncidentId, loadIncidentContext]);

  const handleRunRecommendations = async () => {
    if (!selectedIncidentId) return;
    setError(null);
    setNotice(null);
    try {
      const result = await incidentsService.runRecommendations(selectedIncidentId, 25000);
      setRecommendations(result);
      setNotice('Recommendation evidence generated. Review options below; final destination requires human confirmation.');
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to generate recommendations'));
    }
  };

  const handleRecordVerification = async () => {
    if (!selectedIncidentId || !verHospitalId || !verNotes.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await incidentsService.recordVerification(selectedIncidentId, {
        hospitalId: verHospitalId,
        contactPersonName: verContactName || undefined,
        contactPhoneUsed: verPhone || undefined,
        sourceType: verSimulated ? 'SIMULATED_RESPONSE' : 'PHONE_VERIFICATION',
        responseStatus: verStatus,
        contactNotes: verNotes,
        checklist: [{ itemCode: 'BED_AVAILABLE', result: verStatus === 'CONFIRMED_READY' ? 'YES' : 'UNCERTAIN' }],
      });
      setVerNotes('');
      setNotice('Incident-specific readiness verification appended (historical records preserved).');
      await loadIncidentContext(selectedIncidentId);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to record verification'));
    }
  };

  const handleCreateReferral = async () => {
    if (!selectedIncidentId || !verHospitalId) return;
    setError(null);
    setNotice(null);
    try {
      await referralsService.create({
        incidentId: selectedIncidentId,
        hospitalId: verHospitalId,
        sendImmediately: true,
        notes: 'Sent via Coordination Dashboard',
      });
      setNotice('Referral created and sent.');
      await loadIncidentContext(selectedIncidentId);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to create referral'));
    }
  };

  const handleSelectDestination = async () => {
    if (!selectedIncidentId || !destHospitalId || !destRationale.trim()) return;
    setError(null);
    setNotice(null);
    try {
      await incidentsService.selectDestination(selectedIncidentId, {
        hospitalId: destHospitalId,
        rationale: destRationale,
        overrideAcknowledged: overrideAck,
        overrideJustification: overrideAck ? overrideJust : undefined,
      });
      setNotice('Authorised human final destination recorded.');
      await loadBase();
      await loadIncidentContext(selectedIncidentId);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to select final destination'));
    }
  };

  if (loading) return <LoadingState message="Loading coordination workspace..." />;

  return (
    <Stack spacing={6}>
      {error && <ErrorState message={error} onRetry={() => void loadBase()} />}
      {notice && (
        <Box p={3} bg="green.50" borderWidth="1px" borderColor="green.200" borderRadius="md">
          <Text fontSize="sm" color="green.800">
            {notice}
          </Text>
        </Box>
      )}

      <DisclaimerBanner text="Advisory decision-support only: RescueChain never automatically selects the nearest hospital, never marks unverified hospitals as ready, and OSRM road ETAs are NOT traffic-aware." />

      <Box bg="white" p={4} borderRadius="lg" borderWidth="1px">
        <HStack wrap="wrap" gap={3} align="flex-end">
          <FormControl maxW="md">
            <FormLabel fontSize="xs">Active Incident</FormLabel>
            <Select
              size="sm"
              value={selectedIncidentId}
              onChange={(e) => {
                setSelectedIncidentId(e.target.value);
                setRecommendations(null);
              }}
            >
              {incidents.map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.incidentCode} — {inc.severityLevel} ({inc.status})
                </option>
              ))}
            </Select>
          </FormControl>
          <Button
            size="sm"
            colorScheme="blue"
            isDisabled={!selectedIncidentId}
            onClick={() => void handleRunRecommendations()}
          >
            Run Filter-First Recommendations
          </Button>
        </HStack>
      </Box>

      {recommendations && (
        <Stack spacing={4}>
          {recommendations.warnings.map((w, idx) => (
            <DisclaimerBanner key={idx} text={w} />
          ))}
          <RecommendationSection
            title="Verified Ready (Fresh + CONFIRMED_READY)"
            items={recommendations.verifiedReady}
            colorScheme="green"
          />
          <RecommendationSection
            title="Conditionally Ready (Fresh + CONDITIONALLY_READY)"
            items={recommendations.conditionallyReady}
            colorScheme="orange"
          />
          <RecommendationSection
            title="Unverified / Stale (Requires Phone Verification)"
            items={recommendations.unverifiedOrStale}
            colorScheme="yellow"
          />
          <RecommendationSection
            title="Not Ready (Reported Unavailable)"
            items={recommendations.notReady}
            colorScheme="red"
          />
          <RecommendationSection
            title="Excluded (Missing Mandatory Capabilities)"
            items={recommendations.excluded}
            colorScheme="gray"
          />
        </Stack>
      )}

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
        <Heading size="sm" mb={3}>
          Phone Readiness Verification & Referral Creation
        </Heading>
        <Stack spacing={3}>
          <HStack wrap="wrap" gap={3}>
            <FormControl maxW="xs">
              <FormLabel fontSize="xs">Hospital</FormLabel>
              <Select size="sm" value={verHospitalId} onChange={(e) => setVerHospitalId(e.target.value)}>
                {hospitals.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </Select>
            </FormControl>
            <FormControl maxW="200px">
              <FormLabel fontSize="xs">Response Status</FormLabel>
              <Select
                size="sm"
                value={verStatus}
                onChange={(e) =>
                  setVerStatus(
                    e.target.value as
                      | 'CONFIRMED_READY'
                      | 'CONDITIONALLY_READY'
                      | 'NOT_READY'
                      | 'UNREACHABLE'
                      | 'PENDING_CALLBACK',
                  )
                }
              >
                <option value="CONFIRMED_READY">CONFIRMED_READY</option>
                <option value="CONDITIONALLY_READY">CONDITIONALLY_READY</option>
                <option value="NOT_READY">NOT_READY</option>
                <option value="UNREACHABLE">UNREACHABLE</option>
                <option value="PENDING_CALLBACK">PENDING_CALLBACK</option>
              </Select>
            </FormControl>
            <FormControl maxW="200px">
              <FormLabel fontSize="xs">Contact Person</FormLabel>
              <Input size="sm" value={verContactName} onChange={(e) => setVerContactName(e.target.value)} />
            </FormControl>
            <FormControl maxW="180px">
              <FormLabel fontSize="xs">Phone Used</FormLabel>
              <Input size="sm" value={verPhone} onChange={(e) => setVerPhone(e.target.value)} />
            </FormControl>
          </HStack>
          <FormControl>
            <FormLabel fontSize="xs">Contact Notes</FormLabel>
            <Textarea
              size="sm"
              placeholder="Document bed/equipment/specialist confirmation notes"
              value={verNotes}
              onChange={(e) => setVerNotes(e.target.value)}
            />
          </FormControl>
          <Checkbox isChecked={verSimulated} onChange={(e) => setVerSimulated(e.target.checked)}>
            Tag as SIMULATED_RESPONSE (prototype testing)
          </Checkbox>
          <HStack spacing={3}>
            <Button size="sm" colorScheme="blue" onClick={() => void handleRecordVerification()}>
              Record Verification
            </Button>
            <Button size="sm" variant="outline" colorScheme="blue" onClick={() => void handleCreateReferral()}>
              Send Referral to Hospital
            </Button>
          </HStack>
        </Stack>
      </Box>

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
        <Heading size="sm" mb={3}>
          Authorised Human Final Destination Selection
        </Heading>
        <Stack spacing={3}>
          <FormControl maxW="md">
            <FormLabel fontSize="xs">Destination Hospital</FormLabel>
            <Select size="sm" value={destHospitalId} onChange={(e) => setDestHospitalId(e.target.value)}>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </Select>
          </FormControl>
          <FormControl>
            <FormLabel fontSize="xs">Selection Rationale (Required)</FormLabel>
            <Textarea
              size="sm"
              placeholder="Why is this hospital selected by the authorised coordinator?"
              value={destRationale}
              onChange={(e) => setDestRationale(e.target.value)}
            />
          </FormControl>
          <Checkbox isChecked={overrideAck} onChange={(e) => setOverrideAck(e.target.checked)}>
            Acknowledge override if hospital lacks accepted referral or fresh CONFIRMED_READY verification
          </Checkbox>
          {overrideAck && (
            <Input
              size="sm"
              placeholder="Mandatory override justification"
              value={overrideJust}
              onChange={(e) => setOverrideJust(e.target.value)}
            />
          )}
          <Button size="sm" colorScheme="green" alignSelf="flex-start" onClick={() => void handleSelectDestination()}>
            Confirm Final Destination
          </Button>
        </Stack>
      </Box>

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
        <Heading size="sm" mb={3}>
          Verification History ({verifications.length}) & Referrals ({referrals.length})
        </Heading>
        {verifications.length === 0 && referrals.length === 0 ? (
          <EmptyState
            title="No verification or referral records yet"
            description="Record a phone verification or send a referral for the selected incident."
          />
        ) : (
          <Stack spacing={3}>
            {verifications.map((v) => (
              <Box key={v.id} p={3} bg="gray.50" borderRadius="md" fontSize="xs">
                <HStack justify="space-between" wrap="wrap">
                  <HStack>
                    <StatusBadge status={v.responseStatus} />
                    <StatusBadge status={v.freshness} />
                    <SimulatedTag isSimulated={v.isSimulated} />
                  </HStack>
                  <Text color="gray.500">{new Date(v.verifiedAt).toLocaleString()}</Text>
                </HStack>
                <Text mt={1}>{v.contactNotes}</Text>
              </Box>
            ))}
            {referrals.map((r) => (
              <Box key={r.id} p={3} borderWidth="1px" borderRadius="md" fontSize="xs">
                <HStack justify="space-between" wrap="wrap">
                  <Text fontWeight="semibold">{r.referralCode}</Text>
                  <StatusBadge status={r.status} />
                </HStack>
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
