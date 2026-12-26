'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Box,
  Button,
  Center,
  Divider,
  FormControl,
  FormErrorMessage,
  FormLabel,
  Heading,
  Input,
  SimpleGrid,
  Stack,
  Text,
} from '@chakra-ui/react';
import { useAuth } from '@/components/AuthContext';
import { DisclaimerBanner } from '@/components/StateViews';
import {
  extractApiErrorMessage,
  getHomeRouteForRoles,
  type RoleCode,
} from '@/lib/services/contracts';

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormValues = z.infer<typeof loginSchema>;

const DEMO_ROLES: { code: RoleCode; label: string }[] = [
  { code: 'CONTROL_ROOM_OPERATOR', label: 'Control Room' },
  { code: 'EMERGENCY_COORDINATOR', label: 'Coordinator' },
  { code: 'AMBULANCE_DRIVER', label: 'Ambulance Driver' },
  { code: 'MEDICAL_STAFF', label: 'Medical Staff' },
  { code: 'HOSPITAL_REPRESENTATIVE', label: 'Hospital Rep' },
  { code: 'ADMIN', label: 'Admin' },
];

export default function LoginPage() {
  const router = useRouter();
  const { login, demoLogin } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const [activeDemoRole, setActiveDemoRole] = useState<RoleCode | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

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
      setServerError(extractApiErrorMessage(error, 'One-click demo sign in failed'));
    } finally {
      setActiveDemoRole(null);
    }
  };

  return (
    <Center minH="100vh" px={4} bg="gray.50">
      <Box
        w="full"
        maxW="md"
        bg="white"
        p={8}
        borderRadius="xl"
        borderWidth="1px"
        shadow="sm"
      >
        <Stack spacing={5}>
          <Box>
            <Heading size="lg" color="blue.700">
              RescueChain
            </Heading>
            <Text fontSize="sm" color="gray.600" mt={1}>
              Sign in with your authorised personnel account. Sessions use secure HttpOnly cookies.
            </Text>
          </Box>

          <DisclaimerBanner text="Prototype coordination & decision-support platform. Not connected to the live 108 dispatch system or real hospital EHRs." />

          {serverError && (
            <Box p={3} borderRadius="md" bg="red.50" borderWidth="1px" borderColor="red.200">
              <Text fontSize="sm" color="red.700">
                {serverError}
              </Text>
            </Box>
          )}

          <Box>
            <Text fontSize="xs" fontWeight="semibold" color="gray.500" mb={2} textTransform="uppercase">
              One-Click Demo Sign In
            </Text>
            <SimpleGrid columns={2} spacing={2}>
              {DEMO_ROLES.map((role) => (
                <Button
                  key={role.code}
                  size="sm"
                  variant="outline"
                  colorScheme="blue"
                  isLoading={activeDemoRole === role.code}
                  isDisabled={activeDemoRole !== null && activeDemoRole !== role.code}
                  onClick={() => void handleDemoLogin(role.code)}
                >
                  {role.label}
                </Button>
              ))}
            </SimpleGrid>
          </Box>

          <Divider />

          <form onSubmit={handleSubmit(onSubmit)} noValidate>
            <Stack spacing={4}>
              <FormControl isInvalid={Boolean(errors.email)}>
                <FormLabel fontSize="sm">Email</FormLabel>
                <Input
                  type="email"
                  placeholder="operator@demo.rescuechain.local"
                  {...register('email')}
                />
                <FormErrorMessage>{errors.email?.message}</FormErrorMessage>
              </FormControl>

              <FormControl isInvalid={Boolean(errors.password)}>
                <FormLabel fontSize="sm">Password</FormLabel>
                <Input
                  type="password"
                  placeholder="Enter your password"
                  {...register('password')}
                />
                <FormErrorMessage>{errors.password?.message}</FormErrorMessage>
              </FormControl>

              <Button
                type="submit"
                colorScheme="blue"
                isLoading={isSubmitting}
                isDisabled={activeDemoRole !== null}
                w="full"
              >
                Sign in
              </Button>
            </Stack>
          </form>
        </Stack>
      </Box>
    </Center>
  );
}
