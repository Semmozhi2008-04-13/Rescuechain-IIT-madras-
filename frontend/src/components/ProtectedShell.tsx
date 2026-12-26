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
  Icon,
  Stack,
  Text,
} from '@chakra-ui/react';
import {
  Activity,
  Ambulance,
  ArrowLeft,
  Building2,
  GitBranch,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { getHomeRouteForRoles, type RoleCode } from '@/lib/services/contracts';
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
    icon: <Activity size={15} />,
  },
  {
    href: '/coordination',
    label: 'Coordination',
    roles: ['EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR', 'ADMIN'],
    icon: <GitBranch size={15} />,
  },
  {
    href: '/ambulance',
    label: 'Ambulance',
    roles: ['MEDICAL_STAFF', 'AMBULANCE_DRIVER'],
    icon: <Ambulance size={15} />,
  },
  {
    href: '/hospital',
    label: 'Hospital',
    roles: ['HOSPITAL_REPRESENTATIVE'],
    icon: <Building2 size={15} />,
  },
  {
    href: '/admin',
    label: 'Admin',
    roles: ['ADMIN'],
    icon: <ShieldCheck size={15} />,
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
  const homeRoute = getHomeRouteForRoles(user.roles);

  const handleLogout = async () => {
    await logout();
    router.replace('/login');
  };

  const accessDeniedView = (
    <Box maxW="7xl" mx="auto" px={{ base: 4, md: 6 }} py={10}>
      <Box p={6} bg="white" borderWidth="1px" borderColor="red.200" borderRadius="xl" shadow="xs">
        <Stack spacing={3} align="flex-start">
          <Heading size="sm" color="red.700">
            Access Denied
          </Heading>
          <Text fontSize="sm" color="gray.600">
            Your current role does not permit access to {title}.
          </Text>
          <Button
            as={Link}
            href={homeRoute}
            size="sm"
            colorScheme="blue"
            leftIcon={<ArrowLeft size={14} />}
          >
            Back to My Workspace
          </Button>
        </Stack>
      </Box>
    </Box>
  );

  return (
    <Box minH="100vh" bg="#f1f5f9">
      <Box
        as="header"
        bg="navy.900"
        color="white"
        borderBottomWidth="1px"
        borderColor="whiteAlpha.100"
        px={{ base: 4, md: 5 }}
        py={2.5}
        position="sticky"
        top={0}
        zIndex={1000}
      >
        <Flex
          align="center"
          justify="space-between"
          wrap="wrap"
          gap={3}
          maxW={fullBleed ? 'full' : '7xl'}
          mx="auto"
        >
          <HStack spacing={{ base: 3, md: 6 }} wrap="wrap">
            <Link href={homeRoute}>
              <HStack spacing={2.5}>
                <Flex
                  w={8}
                  h={8}
                  borderRadius="lg"
                  align="center"
                  justify="center"
                  bgGradient="linear(to-br, blue.500, cyan.400)"
                  flexShrink={0}
                >
                  <Icon as={Activity} boxSize={4} color="white" />
                </Flex>
                <Box lineHeight={1.15}>
                  <Text fontWeight="bold" fontSize="sm" letterSpacing="tight" color="white">
                    RescueChain
                  </Text>
                  <Text fontSize="0.62rem" color="gray.400" display={{ base: 'none', sm: 'block' }}>
                    {title}
                  </Text>
                </Box>
              </HStack>
            </Link>

            <HStack as="nav" aria-label="Main navigation" spacing={1} wrap="wrap">
              {visibleNav.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Button
                    key={item.href}
                    as={Link}
                    href={item.href}
                    size="xs"
                    px={3}
                    py={2}
                    h="30px"
                    variant="ghost"
                    bg={active ? 'whiteAlpha.200' : 'transparent'}
                    color={active ? 'white' : 'gray.300'}
                    _hover={{ bg: 'whiteAlpha.150', color: 'white' }}
                    leftIcon={item.icon}
                  >
                    {item.label}
                  </Button>
                );
              })}
            </HStack>
          </HStack>

          <HStack spacing={3} wrap="wrap">
            <Box textAlign="right" display={{ base: 'none', md: 'block' }}>
              <Text fontSize="xs" fontWeight="semibold" color="gray.100" lineHeight={1.2}>
                {user.fullName}
              </Text>
              <HStack justify="flex-end" spacing={1} mt={0.5}>
                {user.roles.map((r) => (
                  <Badge
                    key={r}
                    bg="rgba(56, 189, 248, 0.16)"
                    color="cyan.200"
                    fontSize="0.58rem"
                    px={1.5}
                    py={0}
                  >
                    {r.replace(/_/g, ' ')}
                  </Badge>
                ))}
              </HStack>
            </Box>
            <Button
              size="xs"
              h="30px"
              variant="outline"
              color="gray.100"
              borderColor="whiteAlpha.300"
              _hover={{ bg: 'whiteAlpha.100', borderColor: 'whiteAlpha.500' }}
              leftIcon={<LogOut size={13} />}
              onClick={() => void handleLogout()}
            >
              Sign out
            </Button>
          </HStack>
        </Flex>
      </Box>

      {fullBleed ? (
        !permitted ? (
          accessDeniedView
        ) : (
          <Box as="main" w="full">
            {children}
          </Box>
        )
      ) : !permitted ? (
        accessDeniedView
      ) : (
        <Box as="main" maxW="7xl" mx="auto" px={{ base: 4, md: 6 }} py={6}>
          <Stack spacing={5}>
            <Box>
              <Heading size="md" color="navy.900" letterSpacing="tight">
                {title}
              </Heading>
              {subtitle && (
                <Text fontSize="sm" color="gray.600" mt={1}>
                  {subtitle}
                </Text>
              )}
            </Box>
            {children}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
