'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Badge,
  Box,
  Button,
  Container,
  Flex,
  FormControl,
  FormErrorMessage,
  FormLabel,
  Heading,
  HStack,
  Icon,
  Input,
  SimpleGrid,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react';
import {
  Activity,
  Ambulance,
  ArrowLeft,
  ArrowRight,
  Building2,
  GitBranch,
  Lock,
  Radio,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import type { ElementType } from 'react';
import { useAuth } from '@/components/AuthContext';
import {
  extractApiErrorMessage,
  getHomeRouteForRoles,
  type RoleCode,
} from '@/lib/services/contracts';

type LoginView = 'entry' | 'demo' | 'signin';

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

interface DemoRoleOption {
  code: RoleCode;
  label: string;
  description: string;
  icon: ElementType;
}

const DEMO_ROLES: DemoRoleOption[] = [
  {
    code: 'CONTROL_ROOM_OPERATOR',
    label: 'Control Room Operator',
    description: 'Register emergencies, dispatch units, and monitor the live map.',
    icon: Radio,
  },
  {
    code: 'EMERGENCY_COORDINATOR',
    label: 'Emergency Coordinator',
    description: 'Match hospital capabilities, verify readiness, and send referrals.',
    icon: GitBranch,
  },
  {
    code: 'AMBULANCE_DRIVER',
    label: 'Ambulance Driver',
    description: 'Follow dispatch assignments and share live vehicle GPS.',
    icon: Ambulance,
  },
  {
    code: 'MEDICAL_STAFF',
    label: 'Medical Staff',
    description: 'Record patient assessments and required clinical capabilities.',
    icon: Stethoscope,
  },
  {
    code: 'HOSPITAL_REPRESENTATIVE',
    label: 'Hospital Representative',
    description: 'Review incoming emergency requests and confirm acceptance.',
    icon: Building2,
  },
  {
    code: 'ADMIN',
    label: 'System Administrator',
    description: 'Manage users, hospitals, ambulances, and audit records.',
    icon: ShieldCheck,
  },
];

function SubtleMapBackdrop() {
  return (
    <Box
      position="absolute"
      inset={0}
      overflow="hidden"
      pointerEvents="none"
      aria-hidden="true"
    >
      {/* Soft radial lighting over a calm emergency-slate canvas */}
      <Box
        position="absolute"
        inset={0}
        bg="radial-gradient(ellipse 80% 60% at 50% 20%, rgba(37, 99, 235, 0.22), transparent 70%), radial-gradient(ellipse 55% 45% at 85% 80%, rgba(14, 165, 233, 0.14), transparent 70%)"
      />
      {/* Subtle geometric coordinate grid & route lines evoking a dispatch map */}
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        style={{ position: 'absolute', inset: 0, opacity: 0.22 }}
      >
        <defs>
          <pattern id="rc-grid" width="72" height="72" patternUnits="userSpaceOnUse">
            <path
              d="M 72 0 L 0 0 0 72"
              fill="none"
              stroke="rgba(148, 163, 184, 0.22)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="1440" height="900" fill="url(#rc-grid)" />
        {/* Stylized road/response corridors */}
        <path
          d="M -60 660 C 210 560, 310 390, 560 420 S 940 240, 1210 280 S 1420 180, 1520 140"
          fill="none"
          stroke="rgba(56, 189, 248, 0.45)"
          strokeWidth="2"
          strokeDasharray="6 8"
        />
        <path
          d="M 180 940 C 310 740, 480 650, 720 560 S 1120 520, 1480 390"
          fill="none"
          stroke="rgba(96, 165, 250, 0.35)"
          strokeWidth="1.5"
        />
        <path
          d="M 90 120 C 280 260, 440 250, 560 420 S 820 620, 1080 690"
          fill="none"
          stroke="rgba(148, 163, 184, 0.28)"
          strokeWidth="1.5"
        />
        {/* Faint map nodes */}
        <circle cx="560" cy="420" r="6" fill="#38bdf8" />
        <circle cx="560" cy="420" r="18" fill="none" stroke="#38bdf8" strokeWidth="1" opacity="0.5" />
        <circle cx="1010" cy="260" r="5" fill="#60a5fa" />
        <circle cx="1010" cy="260" r="14" fill="none" stroke="#60a5fa" strokeWidth="1" opacity="0.4" />
        <circle cx="320" cy="540" r="4" fill="#94a3b8" />
        <circle cx="890" cy="585" r="5" fill="#38bdf8" opacity="0.7" />
        <circle cx="1210" cy="280" r="4" fill="#60a5fa" opacity="0.8" />
      </svg>
    </Box>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const { login, demoLogin } = useAuth();
  const [view, setView] = useState<LoginView>('entry');
  const [serverError, setServerError] = useState<string | null>(null);
  const [activeDemoRole, setActiveDemoRole] = useState<RoleCode | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const switchView = (next: LoginView) => {
    setServerError(null);
    setView(next);
  };

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      const user = await login(values.email, values.password);
      router.replace(getHomeRouteForRoles(user.roles));
    } catch (error) {
      setServerError(extractApiErrorMessage(error, 'Invalid email or password'));
    }
  };

  const handleDemoLogin = async (roleCode: RoleCode) => {
    setServerError(null);
    setActiveDemoRole(roleCode);
    try {
      const user = await demoLogin(roleCode);
      router.replace(getHomeRouteForRoles(user.roles));
    } catch (error) {
      setServerError(
        extractApiErrorMessage(error, 'Demo access is currently unavailable.'),
      );
    } finally {
      setActiveDemoRole(null);
    }
  };

  return (
    <Flex
      direction="column"
      minH="100vh"
      bg="slate.950"
      style={{ backgroundColor: '#0b1220' }}
      color="white"
      position="relative"
    >
      <SubtleMapBackdrop />

      {/* Top brand bar */}
      <Box as="header" position="relative" zIndex={1} w="full">
        <Container maxW="5xl" py={6} px={{ base: 5, md: 8 }}>
          <Flex align="center" justify="space-between">
            <HStack
              spacing={3}
              cursor={view === 'entry' ? 'default' : 'pointer'}
              onClick={() => view !== 'entry' && switchView('entry')}
            >
              <Flex
                w={9}
                h={9}
                borderRadius="lg"
                align="center"
                justify="center"
                bgGradient="linear(to-br, blue.500, cyan.400)"
                shadow="0 4px 16px rgba(37, 99, 235, 0.35)"
              >
                <Icon as={Activity} boxSize={5} color="white" />
              </Flex>
              <Text fontWeight="bold" fontSize="lg" letterSpacing="tight">
                RescueChain
              </Text>
            </HStack>

            {view === 'demo' && (
              <Badge
                bg="rgba(14, 165, 233, 0.16)"
                color="cyan.200"
                borderWidth="1px"
                borderColor="rgba(56, 189, 248, 0.35)"
                px={3}
                py={1}
                borderRadius="full"
                fontSize="xs"
                letterSpacing="wider"
              >
                DEMO MODE
              </Badge>
            )}
          </Flex>
        </Container>
      </Box>

      {/* Main content */}
      <Flex
        as="main"
        flex={1}
        align="center"
        justify="center"
        position="relative"
        zIndex={1}
        px={{ base: 5, md: 8 }}
        py={{ base: 8, md: 12 }}
      >
        {/* 1. Simplified Entry View */}
        {view === 'entry' && (
          <Container maxW="2xl" px={0} textAlign="center">
            <Stack spacing={7} align="center">
              <Heading
                as="h1"
                fontSize={{ base: '3xl', sm: '4xl', md: '5xl' }}
                fontWeight="bold"
                letterSpacing="tight"
                lineHeight={1.12}
              >
                Emergency Response Coordination
              </Heading>

              <Text
                fontSize={{ base: 'md', md: 'lg' }}
                color="gray.300"
                maxW="xl"
                lineHeight={1.65}
              >
                Connecting accident locations, ambulances, control rooms, and
                hospitals in one coordinated workflow—from first alert to confirmed
                arrival.
              </Text>

              <Stack
                direction={{ base: 'column', sm: 'row' }}
                spacing={4}
                pt={2}
                w={{ base: 'full', sm: 'auto' }}
              >
                <Button
                  size="lg"
                  px={8}
                  bg="blue.500"
                  color="white"
                  _hover={{ bg: 'blue.400', transform: 'translateY(-1px)' }}
                  _active={{ bg: 'blue.600', transform: 'translateY(0)' }}
                  transition="all 0.15s ease"
                  rightIcon={<ArrowRight size={18} />}
                  onClick={() => switchView('demo')}
                >
                  Explore RescueChain Demo
                </Button>

                <Button
                  size="lg"
                  px={7}
                  variant="outline"
                  color="gray.100"
                  borderColor="whiteAlpha.300"
                  _hover={{ bg: 'whiteAlpha.100', borderColor: 'whiteAlpha.500' }}
                  leftIcon={<Lock size={16} />}
                  onClick={() => switchView('signin')}
                >
                  Authorized Personnel Sign In
                </Button>
              </Stack>
            </Stack>
          </Container>
        )}

        {/* 2. Demo Role Selection View */}
        {view === 'demo' && (
          <Container maxW="4xl" px={0}>
            <Stack spacing={6}>
              <Button
                alignSelf="flex-start"
                variant="ghost"
                size="sm"
                color="gray.300"
                _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
                leftIcon={<ArrowLeft size={16} />}
                onClick={() => switchView('entry')}
              >
                Back
              </Button>

              <Box>
                <Heading as="h1" size="xl" fontWeight="bold" letterSpacing="tight">
                  Choose a Demo Role
                </Heading>
                <Text fontSize="sm" color="gray.300" mt={2} maxW="xl">
                  Select a workspace to explore how RescueChain coordinates an
                  emergency across teams. You will be signed into a temporary demo
                  session.
                </Text>
              </Box>

              {serverError && (
                <Box
                  p={3}
                  borderRadius="lg"
                  bg="rgba(239, 68, 68, 0.14)"
                  borderWidth="1px"
                  borderColor="rgba(248, 113, 113, 0.35)"
                >
                  <Text fontSize="sm" color="red.200">
                    {serverError}
                  </Text>
                </Box>
              )}

              <SimpleGrid columns={{ base: 1, sm: 2, md: 3 }} spacing={4}>
                {DEMO_ROLES.map((role) => {
                  const isLoading = activeDemoRole === role.code;
                  const isDisabled = activeDemoRole !== null && !isLoading;

                  return (
                    <Box
                      key={role.code}
                      as="button"
                      type="button"
                      textAlign="left"
                      p={5}
                      borderRadius="xl"
                      bg="rgba(255, 255, 255, 0.04)"
                      borderWidth="1px"
                      borderColor="whiteAlpha.200"
                      transition="all 0.15s ease"
                      opacity={isDisabled ? 0.5 : 1}
                      cursor={isDisabled ? 'not-allowed' : 'pointer'}
                      disabled={isDisabled}
                      _hover={
                        isDisabled
                          ? undefined
                          : {
                              bg: 'rgba(59, 130, 246, 0.12)',
                              borderColor: 'blue.400',
                              transform: 'translateY(-2px)',
                            }
                      }
                      _focusVisible={{
                        outline: '2px solid',
                        outlineColor: 'cyan.400',
                        outlineOffset: '2px',
                      }}
                      onClick={() => void handleDemoLogin(role.code)}
                    >
                      <Stack spacing={3}>
                        <Flex align="center" justify="space-between">
                          <Flex
                            w={9}
                            h={9}
                            borderRadius="lg"
                            align="center"
                            justify="center"
                            bg="rgba(59, 130, 246, 0.16)"
                            color="cyan.300"
                          >
                            <Icon as={role.icon} boxSize={5} />
                          </Flex>
                          {isLoading ? (
                            <Spinner size="sm" color="cyan.300" />
                          ) : (
                            <Icon as={ArrowRight} boxSize={4} color="gray.400" />
                          )}
                        </Flex>

                        <Box>
                          <Text fontWeight="semibold" fontSize="sm" color="white">
                            {role.label}
                          </Text>
                          <Text fontSize="xs" color="gray.400" mt={1} lineHeight={1.5}>
                            {role.description}
                          </Text>
                        </Box>
                      </Stack>
                    </Box>
                  );
                })}
              </SimpleGrid>
            </Stack>
          </Container>
        )}

        {/* 3. Authorized Personnel Sign-In View */}
        {view === 'signin' && (
          <Container maxW="md" px={0}>
            <Stack spacing={5}>
              <Button
                alignSelf="flex-start"
                variant="ghost"
                size="sm"
                color="gray.300"
                _hover={{ color: 'white', bg: 'whiteAlpha.100' }}
                leftIcon={<ArrowLeft size={16} />}
                onClick={() => switchView('entry')}
              >
                Back
              </Button>

              <Box
                bg="white"
                color="gray.800"
                p={{ base: 6, sm: 8 }}
                borderRadius="2xl"
                shadow="2xl"
              >
                <Stack spacing={5}>
                  <Box>
                    <Heading as="h1" size="md" color="gray.900" letterSpacing="tight">
                      Authorized Personnel Sign In
                    </Heading>
                    <Text fontSize="sm" color="gray.600" mt={1}>
                      Enter your assigned credentials to access your workspace.
                    </Text>
                  </Box>

                  {serverError && (
                    <Box
                      p={3}
                      borderRadius="md"
                      bg="red.50"
                      borderWidth="1px"
                      borderColor="red.200"
                    >
                      <Text fontSize="sm" color="red.700">
                        {serverError}
                      </Text>
                    </Box>
                  )}

                  <form onSubmit={handleSubmit(onSubmit)} noValidate>
                    <Stack spacing={4}>
                      <FormControl isInvalid={Boolean(errors.email)}>
                        <FormLabel fontSize="sm" color="gray.700">
                          Email
                        </FormLabel>
                        <Input
                          type="email"
                          placeholder="name@organization.org"
                          autoComplete="email"
                          {...register('email')}
                        />
                        <FormErrorMessage>{errors.email?.message}</FormErrorMessage>
                      </FormControl>

                      <FormControl isInvalid={Boolean(errors.password)}>
                        <FormLabel fontSize="sm" color="gray.700">
                          Password
                        </FormLabel>
                        <Input
                          type="password"
                          placeholder="Enter your password"
                          autoComplete="current-password"
                          {...register('password')}
                        />
                        <FormErrorMessage>{errors.password?.message}</FormErrorMessage>
                      </FormControl>

                      <Button
                        type="submit"
                        colorScheme="blue"
                        size="lg"
                        fontSize="sm"
                        isLoading={isSubmitting}
                        w="full"
                      >
                        Sign In
                      </Button>
                    </Stack>
                  </form>

                  <Button
                    variant="link"
                    size="sm"
                    colorScheme="blue"
                    onClick={() => switchView('demo')}
                  >
                    Or explore the demo instead
                  </Button>
                </Stack>
              </Box>
            </Stack>
          </Container>
        )}
      </Flex>

      {/* Subtle footer disclaimer */}
      <Box as="footer" position="relative" zIndex={1} w="full">
        <Container maxW="5xl" py={5} px={{ base: 5, md: 8 }}>
          <Text fontSize="xs" color="gray.500" textAlign="center">
            Prototype emergency coordination platform using simulated data. Not connected
            to live 108 dispatch systems or real hospital EHRs.
          </Text>
        </Container>
      </Box>
    </Flex>
  );
}
