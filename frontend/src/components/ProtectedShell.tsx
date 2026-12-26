'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactElement, type ReactNode } from 'react';
import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  HStack,
  Stack,
  Text,
} from '@chakra-ui/react';
import {
  Activity,
  Ambulance,
  Building2,
  GitBranch,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import type { RoleCode } from '@/lib/services/contracts';
import { useAuth } from './AuthContext';
import { LoadingState } from './StateViews';

interface NavItem {
  href: string;
  label: string;
  roles: RoleCode[];
  icon: ReactElement;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: '/control-room',
    label: 'Control Room',
    roles: ['CONTROL_ROOM_OPERATOR', 'ADMIN'],
    icon: <Activity size={16} />,
  },
  {
    href: '/coordination',
    label: 'Coordination',
    roles: ['EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR', 'ADMIN'],
    icon: <GitBranch size={16} />,
  },
  {
    href: '/ambulance',
    label: 'Ambulance',
    roles: ['MEDICAL_STAFF', 'AMBULANCE_DRIVER'],
    icon: <Ambulance size={16} />,
  },
  {
    href: '/hospital',
    label: 'Hospital',
    roles: ['HOSPITAL_REPRESENTATIVE'],
    icon: <Building2 size={16} />,
  },
  {
    href: '/admin',
    label: 'Administration',
    roles: ['ADMIN'],
    icon: <ShieldCheck size={16} />,
  },
];

interface ProtectedShellProps {
  allowedRoles: readonly RoleCode[];
  title: string;
  subtitle?: string;
  fullBleed?: boolean;
  children: ReactNode;
}

export function ProtectedShell({
  allowedRoles,
  title,
  subtitle,
  fullBleed = false,
  children,
}: ProtectedShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading, logout, hasAnyRole } = useAuth();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [loading, user, router]);

  if (loading) {
    return <LoadingState message="Verifying RescueChain session..." />;
  }

  if (!user) {
    return <LoadingState message="Redirecting to sign in..." />;
  }

  const permitted = hasAnyRole(allowedRoles);
  const visibleNav = NAV_ITEMS.filter((item) => hasAnyRole(item.roles));

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <Box minH="100vh" bg="gray.50">
      <Box bg="white" borderBottomWidth="1px" px={{ base: 4, md: 6 }} py={3} shadow="xs">
        <Flex align="center" justify="space-between" wrap="wrap" gap={3} maxW="7xl" mx="auto">
          <HStack spacing={6} wrap="wrap">
            <Box>
              <Heading size="sm" color="blue.700">
                RescueChain
              </Heading>
              <Text fontSize="xs" color="gray.500">
                Emergency Hospital Intelligence & Referral Coordination
              </Text>
            </Box>
            <HStack spacing={1} wrap="wrap">
              {visibleNav.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Button
                    key={item.href}
                    as={Link}
                    href={item.href}
                    size="sm"
                    variant={active ? 'solid' : 'ghost'}
                    colorScheme={active ? 'blue' : 'gray'}
                    leftIcon={item.icon}
                  >
                    {item.label}
                  </Button>
                );
              })}
            </HStack>
          </HStack>

          <HStack spacing={3} wrap="wrap">
            <Box textAlign="right">
              <Text fontSize="xs" fontWeight="semibold">
                {user.fullName}
              </Text>
              <HStack justify="flex-end" spacing={1}>
                {user.roles.map((r) => (
                  <Badge key={r} colorScheme="blue" fontSize="0.6rem">
                    {r}
                  </Badge>
                ))}
              </HStack>
            </Box>
            <Button
              size="sm"
              variant="outline"
              leftIcon={<LogOut size={14} />}
              onClick={() => void handleLogout()}
            >
              Sign out
            </Button>
          </HStack>
        </Flex>
      </Box>

      {fullBleed ? (
        !permitted ? (
          <Box maxW="7xl" mx="auto" px={{ base: 4, md: 6 }} py={6}>
            <Box p={6} bg="white" borderWidth="1px" borderColor="red.200" borderRadius="lg">
              <Stack spacing={2}>
                <Heading size="sm" color="red.700">
                  Access Denied
                </Heading>
                <Text fontSize="sm" color="gray.600">
                  Your current role does not permit access to {title}.
                </Text>
              </Stack>
            </Box>
          </Box>
        ) : (
          <Box w="full">{children}</Box>
        )
      ) : (
        <Box maxW="7xl" mx="auto" px={{ base: 4, md: 6 }} py={6}>
          {!permitted ? (
            <Box p={6} bg="white" borderWidth="1px" borderColor="red.200" borderRadius="lg">
              <Stack spacing={2}>
                <Heading size="sm" color="red.700">
                  Access Denied
                </Heading>
                <Text fontSize="sm" color="gray.600">
                  Your current role does not permit access to {title}.
                </Text>
              </Stack>
            </Box>
          ) : (
            <Stack spacing={5}>
              <Box>
                <Heading size="md">{title}</Heading>
                {subtitle && (
                  <Text fontSize="sm" color="gray.600" mt={1}>
                    {subtitle}
                  </Text>
                )}
              </Box>
              {children}
            </Stack>
          )}
        </Box>
      )}
    </Box>
  );
}
