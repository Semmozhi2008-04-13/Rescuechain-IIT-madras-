'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  FormControl,
  FormLabel,
  Heading,
  HStack,
  Input,
  Select,
  Stack,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Table,
  Tabs,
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
import type { AmbulanceWithLocation } from '@/lib/gpsTypes';
import {
  adminService,
  ambulancesService,
  hospitalsService,
} from '@/lib/services/apiServices';
import {
  extractApiErrorMessage,
  type AuditLogRecord,
  type AuthUser,
  type HospitalSummary,
  type RoleCode,
} from '@/lib/services/contracts';

const ALL_ROLES: RoleCode[] = [
  'ADMIN',
  'CONTROL_ROOM_OPERATOR',
  'EMERGENCY_COORDINATOR',
  'MEDICAL_STAFF',
  'AMBULANCE_DRIVER',
  'HOSPITAL_REPRESENTATIVE',
];

export function AdminDashboard() {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [hospitals, setHospitals] = useState<HospitalSummary[]>([]);
  const [ambulances, setAmbulances] = useState<AmbulanceWithLocation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<RoleCode>('CONTROL_ROOM_OPERATOR');
  const [newHospitalId, setNewHospitalId] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [u, h, a, logs] = await Promise.all([
        adminService.listUsers(),
        hospitalsService.list(),
        ambulancesService.list(),
        adminService.listAuditLogs(),
      ]);
      setUsers(u);
      setHospitals(h);
      setAmbulances(a);
      setAuditLogs(logs);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to load administration data'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateUser = async () => {
    setError(null);
    setNotice(null);
    try {
      await adminService.createUser({
        email: newEmail,
        fullName: newName,
        password: newPassword,
        roleCodes: [newRole],
        hospitalId: newRole === 'HOSPITAL_REPRESENTATIVE' ? newHospitalId || null : null,
      });
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setNotice('User account created.');
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to create user'));
    }
  };

  const handleToggleActive = async (target: AuthUser) => {
    setError(null);
    try {
      await adminService.toggleUserActive(target.id, !target.isActive);
      await loadData();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Failed to update user status'));
    }
  };

  if (loading) return <LoadingState message="Loading administration console..." />;

  return (
    <Stack spacing={5}>
      {error && <ErrorState message={error} onRetry={() => void loadData()} />}
      {notice && (
        <Box p={3} bg="green.50" borderWidth="1px" borderColor="green.200" borderRadius="md">
          <Text fontSize="sm" color="green.800">
            {notice}
          </Text>
        </Box>
      )}

      <Tabs variant="enclosed" colorScheme="blue">
        <TabList flexWrap="wrap">
          <Tab>Users ({users.length})</Tab>
          <Tab>Hospitals ({hospitals.length})</Tab>
          <Tab>Ambulances ({ambulances.length})</Tab>
          <Tab>Audit Logs ({auditLogs.length})</Tab>
        </TabList>

        <TabPanels bg="white" borderWidth="1px" borderTopWidth="0" borderBottomRadius="lg">
          <TabPanel>
            <Stack spacing={5}>
              <Box p={4} bg="gray.50" borderRadius="md">
                <Heading size="xs" mb={3}>
                  Register Authorised User (Admin-Controlled)
                </Heading>
                <HStack wrap="wrap" gap={3} align="flex-end">
                  <FormControl maxW="220px">
                    <FormLabel fontSize="xs">Full Name</FormLabel>
                    <Input size="sm" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  </FormControl>
                  <FormControl maxW="240px">
                    <FormLabel fontSize="xs">Email</FormLabel>
                    <Input size="sm" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
                  </FormControl>
                  <FormControl maxW="180px">
                    <FormLabel fontSize="xs">Temporary Password</FormLabel>
                    <Input
                      size="sm"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </FormControl>
                  <FormControl maxW="220px">
                    <FormLabel fontSize="xs">Role</FormLabel>
                    <Select
                      size="sm"
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as RoleCode)}
                    >
                      {ALL_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                  </FormControl>
                  {newRole === 'HOSPITAL_REPRESENTATIVE' && (
                    <FormControl maxW="220px">
                      <FormLabel fontSize="xs">Hospital</FormLabel>
                      <Select
                        size="sm"
                        value={newHospitalId}
                        onChange={(e) => setNewHospitalId(e.target.value)}
                      >
                        <option value="">Select hospital</option>
                        {hospitals.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </Select>
                    </FormControl>
                  )}
                  <Button size="sm" colorScheme="blue" onClick={() => void handleCreateUser()}>
                    Create User
                  </Button>
                </HStack>
              </Box>

              {users.length === 0 ? (
                <EmptyState title="No users found" description="Create an authorised user above." />
              ) : (
                <Box overflowX="auto">
                  <Table size="sm">
                    <Thead>
                      <Tr>
                        <Th>Name</Th>
                        <Th>Email</Th>
                        <Th>Roles</Th>
                        <Th>Status</Th>
                        <Th>Action</Th>
                      </Tr>
                    </Thead>
                    <Tbody>
                      {users.map((u) => (
                        <Tr key={u.id}>
                          <Td fontWeight="semibold">{u.fullName}</Td>
                          <Td>{u.email}</Td>
                          <Td>
                            <HStack wrap="wrap" spacing={1}>
                              {u.roles.map((r) => (
                                <Badge key={r} colorScheme="blue" fontSize="0.6rem">
                                  {r}
                                </Badge>
                              ))}
                            </HStack>
                          </Td>
                          <Td>
                            <Badge colorScheme={u.isActive ? 'green' : 'red'}>
                              {u.isActive ? 'ACTIVE' : 'INACTIVE'}
                            </Badge>
                          </Td>
                          <Td>
                            <Button size="xs" variant="outline" onClick={() => void handleToggleActive(u)}>
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          </Td>
                        </Tr>
                      ))}
                    </Tbody>
                  </Table>
                </Box>
              )}
            </Stack>
          </TabPanel>

          <TabPanel>
            {hospitals.length === 0 ? (
              <EmptyState title="No hospitals" description="Seed or add hospital directory entries." />
            ) : (
              <Box overflowX="auto">
                <Table size="sm">
                  <Thead>
                    <Tr>
                      <Th>Code</Th>
                      <Th>Name</Th>
                      <Th>City</Th>
                      <Th>Trauma</Th>
                      <Th>Phone</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {hospitals.map((h) => (
                      <Tr key={h.id}>
                        <Td>{h.code}</Td>
                        <Td fontWeight="semibold">
                          <HStack spacing={1}>
                            <span>{h.name}</span>
                            <SimulatedTag isSimulated={h.isSimulated} />
                          </HStack>
                        </Td>
                        <Td>{h.city}</Td>
                        <Td>{h.traumaLevel}</Td>
                        <Td>{h.emergencyPhone}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </Box>
            )}
          </TabPanel>

          <TabPanel>
            {ambulances.length === 0 ? (
              <EmptyState title="No ambulances" description="Register ambulances in the fleet registry." />
            ) : (
              <Box overflowX="auto">
                <Table size="sm">
                  <Thead>
                    <Tr>
                      <Th>Call Sign</Th>
                      <Th>Vehicle</Th>
                      <Th>Type</Th>
                      <Th>Status</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {ambulances.map((a) => (
                      <Tr key={a.id}>
                        <Td fontWeight="semibold">
                          <HStack spacing={1}>
                            <span>{a.callSign}</span>
                            <SimulatedTag isSimulated={a.isSimulated} />
                          </HStack>
                        </Td>
                        <Td>{a.vehicleNumber}</Td>
                        <Td>{a.ambulanceType}</Td>
                        <Td>
                          <StatusBadge status={a.status} />
                        </Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </Box>
            )}
          </TabPanel>

          <TabPanel>
            {auditLogs.length === 0 ? (
              <EmptyState title="No audit logs" description="Security and operational events appear here." />
            ) : (
              <Box overflowX="auto">
                <Table size="sm">
                  <Thead>
                    <Tr>
                      <Th>Time</Th>
                      <Th>Action</Th>
                      <Th>Entity</Th>
                      <Th>Outcome</Th>
                      <Th>Roles</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {auditLogs.map((log) => (
                      <Tr key={log.id}>
                        <Td fontSize="xs">{new Date(log.created_at).toLocaleString()}</Td>
                        <Td fontWeight="semibold" fontSize="xs">
                          {log.action}
                        </Td>
                        <Td fontSize="xs">{log.entity_type}</Td>
                        <Td>
                          <StatusBadge status={log.outcome} />
                        </Td>
                        <Td fontSize="xs">{log.actor_roles.join(', ') || '—'}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </Box>
            )}
          </TabPanel>
        </TabPanels>
      </Tabs>
    </Stack>
  );
}
