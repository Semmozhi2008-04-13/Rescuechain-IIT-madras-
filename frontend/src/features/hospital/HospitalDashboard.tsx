'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Input,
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
import { useAuth } from '@/components/AuthContext';
import {
  DisclaimerBanner,
  EmptyState,
  ErrorState,
  LoadingState,
  SimulatedTag,
  StatusBadge,
} from '@/components/StateViews';
import { hospitalsService, referralsService } from '@/lib/services/apiServices';
import {
  extractApiErrorMessage,
  type HospitalDetail,
  type ReferralRecord,
} from '@/lib/services/contracts';

export function HospitalDashboard() {
  const { user } = useAuth();
  const [hospital, setHospital] = useState<HospitalDetail | null>(null);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user?.hospitalId) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [detail, incoming] = await Promise.all([
        hospitalsService.getById(user.hospitalId),
        referralsService.list({ hospitalId: user.hospitalId }),
      ]);
      setHospital(detail);
      setReferrals(incoming);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Unable to load hospital dashboard'));
    } finally {
      setLoading(false);
    }
  }, [user?.hospitalId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRespond = async (
    referralId: string,
    response: 'VIEWED' | 'ACCEPTED' | 'CONDITIONALLY_ACCEPTED' | 'REJECTED',
  ) => {
    setError(null);
    setNotice(null);
    try {
      await referralsService.respond(referralId, {
        response,
        ...(response === 'REJECTED'
          ? { rejectionReason: rejectionReasons[referralId] || 'Capacity unavailable' }
          : { notes: `Recorded ${response} via Hospital Dashboard` }),
      });
      setNotice(
        response === 'ACCEPTED'
          ? 'Referral marked ACCEPTED. Note: hospital acceptance does NOT automatically select final destination.'
          : `Referral response recorded: ${response}.`,
      );
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to submit referral response'));
    }
  };

  if (loading) return <LoadingState message="Loading hospital profile & incoming referrals..." />;
  if (!user?.hospitalId) {
    return (
      <EmptyState
        title="No hospital linked"
        description="Your HOSPITAL_REPRESENTATIVE account must be linked to a hospital by an ADMIN."
      />
    );
  }
  if (error && !hospital) return <ErrorState message={error} onRetry={() => void loadData()} />;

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

      <DisclaimerBanner text="Listed capabilities, equipment counts, and specialist rosters represent persistent DIRECTORY information only (NOT_VERIFIED_LIVE). Coordinators verify current readiness per incident." />

      {hospital && (
        <Box bg="white" p={5} borderRadius="lg" borderWidth="1px">
          <HStack justify="space-between" wrap="wrap" gap={2} mb={3}>
            <Box>
              <HStack spacing={2}>
                <Heading size="sm">{hospital.name}</Heading>
                <SimulatedTag isSimulated={hospital.isSimulated} />
              </HStack>
              <Text fontSize="xs" color="gray.600">
                {hospital.code} · {hospital.facilityType} · Trauma Level: {hospital.traumaLevel} ·
                Emergency Desk: {hospital.emergencyPhone}
              </Text>
            </Box>
            <Badge colorScheme="orange">DIRECTORY: NOT_VERIFIED_LIVE</Badge>
          </HStack>

          <SimpleGrid columns={{ base: 1, md: 3 }} spacing={4}>
            <Box p={3} bg="gray.50" borderRadius="md">
              <Text fontSize="xs" fontWeight="bold" mb={2}>
                Listed Capabilities ({hospital.capabilities.length})
              </Text>
              <Stack spacing={1}>
                {hospital.capabilities.length === 0 ? (
                  <Text fontSize="xs" color="gray.500">None listed</Text>
                ) : (
                  hospital.capabilities.map((c) => (
                    <Text key={c.id} fontSize="xs">
                      • {c.capabilityName} ({c.serviceSchedule})
                    </Text>
                  ))
                )}
              </Stack>
            </Box>

            <Box p={3} bg="gray.50" borderRadius="md">
              <Text fontSize="xs" fontWeight="bold" mb={2}>
                Declared Equipment ({hospital.equipment.length})
              </Text>
              <Stack spacing={1}>
                {hospital.equipment.length === 0 ? (
                  <Text fontSize="xs" color="gray.500">None listed</Text>
                ) : (
                  hospital.equipment.map((e) => (
                    <Text key={e.id} fontSize="xs">
                      • {e.equipmentName}: {e.declaredCount} declared
                    </Text>
                  ))
                )}
              </Stack>
            </Box>

            <Box p={3} bg="gray.50" borderRadius="md">
              <Text fontSize="xs" fontWeight="bold" mb={2}>
                Declared Specialists ({hospital.specialists.length})
              </Text>
              <Stack spacing={1}>
                {hospital.specialists.length === 0 ? (
                  <Text fontSize="xs" color="gray.500">None listed</Text>
                ) : (
                  hospital.specialists.map((s) => (
                    <Text key={s.id} fontSize="xs">
                      • {s.specialtyName}: {s.declaredCount} ({s.onCallPolicy})
                    </Text>
                  ))
                )}
              </Stack>
            </Box>
          </SimpleGrid>
        </Box>
      )}

      <Box bg="white" p={5} borderRadius="lg" borderWidth="1px" overflowX="auto">
        <Heading size="sm" mb={4}>
          Incoming Referrals
        </Heading>
        {referrals.length === 0 ? (
          <EmptyState
            title="No incoming referrals"
            description="Referrals initiated by Emergency Coordinators targeting your hospital will appear here."
          />
        ) : (
          <Table size="sm">
            <Thead>
              <Tr>
                <Th>Referral Code</Th>
                <Th>Status</Th>
                <Th>ETA Snapshot</Th>
                <Th>Response Actions</Th>
              </Tr>
            </Thead>
            <Tbody>
              {referrals.map((ref) => (
                <Tr key={ref.id}>
                  <Td fontWeight="semibold">
                    <HStack spacing={1}>
                      <span>{ref.referralCode}</span>
                      <SimulatedTag isSimulated={ref.isSimulatedHospitalResponse} />
                    </HStack>
                  </Td>
                  <Td>
                    <StatusBadge status={ref.status} />
                  </Td>
                  <Td>
                    {ref.etaMinutesAtCreation !== null ? `${ref.etaMinutesAtCreation} min` : 'N/A'}
                  </Td>
                  <Td>
                    {['SENT', 'VIEWED'].includes(ref.status) ? (
                      <Stack spacing={2}>
                        <HStack spacing={2} wrap="wrap">
                          <Button size="xs" colorScheme="green" onClick={() => void handleRespond(ref.id, 'ACCEPTED')}>
                            Accept
                          </Button>
                          <Button
                            size="xs"
                            colorScheme="orange"
                            onClick={() => void handleRespond(ref.id, 'CONDITIONALLY_ACCEPTED')}
                          >
                            Conditional
                          </Button>
                          <Input
                            size="xs"
                            w="180px"
                            placeholder="Rejection reason"
                            value={rejectionReasons[ref.id] ?? ''}
                            onChange={(e) =>
                              setRejectionReasons((prev) => ({ ...prev, [ref.id]: e.target.value }))
                            }
                          />
                          <Button
                            size="xs"
                            colorScheme="red"
                            variant="outline"
                            onClick={() => void handleRespond(ref.id, 'REJECTED')}
                          >
                            Reject
                          </Button>
                        </HStack>
                      </Stack>
                    ) : (
                      <Text fontSize="xs" color="gray.500">
                        {ref.rejectionReason ?? ref.hospitalResponseNotes ?? 'No action pending'}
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
