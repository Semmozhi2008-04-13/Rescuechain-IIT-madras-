'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Icon,
  Input,
  SimpleGrid,
  Stack,
  Text,
} from '@chakra-ui/react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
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
import { getRescueChainSocket } from '@/lib/socketClient';

export function HospitalDashboard() {
  const { user } = useAuth();
  const [hospital, setHospital] = useState<HospitalDetail | null>(null);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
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

  // Real-time Socket.IO subscription scoped to this hospital room
  useEffect(() => {
    if (!user?.hospitalId) return;
    const socket = getRescueChainSocket();
    const room = `hospital:${user.hospitalId}`;

    const handleConnect = () => {
      setSocketConnected(true);
      socket.emit('room:join', { room });
      void loadData();
    };
    const handleDisconnect = () => setSocketConnected(false);
    const handleWorkflowUpdate = (event: { type?: string; status?: string }) => {
      if (event.type === 'referral:sent' || event.type === 'referral:created') {
        setNotice('New incoming emergency referral received.');
      } else if (event.type === 'destination:selected') {
        setNotice('Control room confirmed this hospital as the selected destination.');
      } else if (event.type === 'clinical_requirement:submitted') {
        setNotice('Patient clinical requirements were updated.');
      }
      void loadData();
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('referral:created', handleWorkflowUpdate);
    socket.on('referral:sent', handleWorkflowUpdate);
    socket.on('referral:responded', handleWorkflowUpdate);
    socket.on('referral:withdrawn', handleWorkflowUpdate);
    socket.on('destination:selected', handleWorkflowUpdate);
    socket.on('clinical_requirement:submitted', handleWorkflowUpdate);

    if (socket.connected) {
      handleConnect();
    } else {
      socket.connect();
    }

    return () => {
      socket.emit('room:leave', { room });
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('referral:created', handleWorkflowUpdate);
      socket.off('referral:sent', handleWorkflowUpdate);
      socket.off('referral:responded', handleWorkflowUpdate);
      socket.off('referral:withdrawn', handleWorkflowUpdate);
      socket.off('destination:selected', handleWorkflowUpdate);
      socket.off('clinical_requirement:submitted', handleWorkflowUpdate);
    };
  }, [user?.hospitalId, loadData]);

  const handleRespond = async (
    referralId: string,
    response: 'VIEWED' | 'ACCEPTED' | 'CONDITIONALLY_ACCEPTED' | 'REJECTED',
  ) => {
    const reason = (rejectionReasons[referralId] ?? '').trim();
    if (response === 'REJECTED' && reason.length < 3) {
      setError('Please enter a rejection reason (at least 3 characters) before rejecting.');
      return;
    }

    setActionLoading(`${referralId}:${response}`);
    setError(null);
    setNotice(null);
    try {
      await referralsService.respond(referralId, {
        response,
        ...(response === 'REJECTED'
          ? { rejectionReason: reason }
          : { notes: `Recorded ${response} via Hospital Dashboard` }),
      });
      setNotice(
        response === 'ACCEPTED'
          ? 'Referral marked ACCEPTED. Control room has been notified; destination confirmation remains a separate coordination step.'
          : `Referral response recorded: ${response}.`,
      );
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to submit referral response'));
    } finally {
      setActionLoading(null);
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

      <DisclaimerBanner text="Listed capabilities, equipment counts, and specialist rosters represent persistent DIRECTORY information only (NOT_VERIFIED_LIVE). Readiness is verified per emergency request." />

      {hospital && (
        <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
          <HStack justify="space-between" wrap="wrap" gap={2} mb={4}>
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
            <HStack spacing={2}>
              <Badge
                colorScheme={socketConnected ? 'green' : 'gray'}
                display="inline-flex"
                alignItems="center"
                gap={1}
              >
                <Icon as={socketConnected ? Wifi : WifiOff} boxSize={3} />
                {socketConnected ? 'LIVE' : 'OFFLINE'}
              </Badge>
              <Badge colorScheme="orange">DIRECTORY: NOT_VERIFIED_LIVE</Badge>
              <Button
                size="xs"
                variant="outline"
                leftIcon={<RefreshCw size={12} />}
                onClick={() => void loadData()}
              >
                Refresh
              </Button>
            </HStack>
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

      <Box bg="white" p={5} borderRadius="xl" borderWidth="1px" shadow="xs">
        <Heading size="sm" mb={4}>
          Incoming Emergency Referrals ({referrals.length})
        </Heading>
        {referrals.length === 0 ? (
          <EmptyState
            title="No incoming referrals"
            description="Emergency referral requests sent to your hospital will appear here in real time."
          />
        ) : (
          <Stack spacing={3}>
            {referrals.map((ref) => {
              const isActionable = ['SENT', 'VIEWED'].includes(ref.status);
              return (
                <Box
                  key={ref.id}
                  p={4}
                  borderWidth="1px"
                  borderColor={isActionable ? 'blue.200' : 'gray.200'}
                  bg={isActionable ? 'blue.50' : 'gray.50'}
                  borderRadius="lg"
                >
                  <HStack justify="space-between" wrap="wrap" gap={2} mb={2}>
                    <HStack spacing={2}>
                      <Text fontWeight="bold" fontSize="sm">
                        {ref.referralCode}
                      </Text>
                      <SimulatedTag isSimulated={ref.isSimulatedHospitalResponse} />
                      <StatusBadge status={ref.status} />
                    </HStack>
                    <Text fontSize="xs" color="gray.600">
                      ETA Snapshot:{' '}
                      {ref.etaMinutesAtCreation !== null ? `${ref.etaMinutesAtCreation} min` : 'N/A'}
                    </Text>
                  </HStack>

                  {isActionable ? (
                    <Stack spacing={3} mt={2}>
                      <HStack spacing={2} wrap="wrap">
                        {ref.status === 'SENT' && (
                          <Button
                            size="sm"
                            variant="outline"
                            isLoading={actionLoading === `${ref.id}:VIEWED`}
                            onClick={() => void handleRespond(ref.id, 'VIEWED')}
                          >
                            Mark Viewed
                          </Button>
                        )}
                        <Button
                          size="sm"
                          colorScheme="green"
                          isLoading={actionLoading === `${ref.id}:ACCEPTED`}
                          onClick={() => void handleRespond(ref.id, 'ACCEPTED')}
                        >
                          Accept Request
                        </Button>
                        <Button
                          size="sm"
                          colorScheme="orange"
                          isLoading={actionLoading === `${ref.id}:CONDITIONALLY_ACCEPTED`}
                          onClick={() => void handleRespond(ref.id, 'CONDITIONALLY_ACCEPTED')}
                        >
                          Conditional Accept
                        </Button>
                      </HStack>
                      <HStack spacing={2} wrap="wrap">
                        <Input
                          size="sm"
                          maxW="sm"
                          bg="white"
                          placeholder="Rejection reason (required to reject)"
                          value={rejectionReasons[ref.id] ?? ''}
                          onChange={(e) =>
                            setRejectionReasons((prev) => ({ ...prev, [ref.id]: e.target.value }))
                          }
                        />
                        <Button
                          size="sm"
                          colorScheme="red"
                          variant="outline"
                          isLoading={actionLoading === `${ref.id}:REJECTED`}
                          onClick={() => void handleRespond(ref.id, 'REJECTED')}
                        >
                          Reject
                        </Button>
                      </HStack>
                    </Stack>
                  ) : (
                    <Text fontSize="xs" color="gray.600">
                      {ref.rejectionReason
                        ? `Rejection reason: ${ref.rejectionReason}`
                        : ref.hospitalResponseNotes ?? 'No action pending'}
                    </Text>
                  )}
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}

