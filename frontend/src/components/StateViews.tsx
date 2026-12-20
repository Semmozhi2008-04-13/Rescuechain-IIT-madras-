'use client';

import {
  Badge,
  Box,
  Button,
  Center,
  Heading,
  HStack,
  Spinner,
  Stack,
  Text,
} from '@chakra-ui/react';
import { AlertCircle, AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

export function LoadingState({ message = 'Loading live data...' }: { message?: string }) {
  return (
    <Center py={12}>
      <Stack align="center" spacing={3}>
        <Spinner size="md" color="blue.500" />
        <Text fontSize="sm" color="gray.600">
          {message}
        </Text>
      </Stack>
    </Center>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Box p={5} borderRadius="lg" bg="red.50" borderWidth="1px" borderColor="red.200">
      <HStack align="flex-start" justify="space-between" wrap="wrap" gap={3}>
        <HStack align="flex-start" spacing={3}>
          <AlertCircle color="#c53030" size={20} />
          <Box>
            <Heading size="xs" color="red.800">
              Unable to load data
            </Heading>
            <Text fontSize="sm" color="red.700" mt={1}>
              {message}
            </Text>
          </Box>
        </HStack>
        {onRetry && (
          <Button size="sm" colorScheme="red" variant="outline" leftIcon={<RefreshCw size={14} />} onClick={onRetry}>
            Retry
          </Button>
        )}
      </HStack>
    </Box>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <Box
      p={8}
      borderRadius="lg"
      borderWidth="1px"
      borderStyle="dashed"
      borderColor="gray.300"
      bg="white"
      textAlign="center"
    >
      <Stack align="center" spacing={2}>
        <Inbox size={26} color="#718096" />
        <Heading size="xs" color="gray.700">
          {title}
        </Heading>
        <Text fontSize="sm" color="gray.500">
          {description}
        </Text>
      </Stack>
    </Box>
  );
}

export function StatusBadge({ status }: { status: string }) {
  let colorScheme = 'gray';
  if (['CONFIRMED_READY', 'ACCEPTED', 'AVAILABLE', 'COMPLETED', 'HANDOVER_COMPLETED', 'FRESH', 'SUCCESS'].includes(status)) {
    colorScheme = 'green';
  } else if (['CONDITIONALLY_READY', 'CONDITIONALLY_ACCEPTED', 'STALE', 'PENDING_CALLBACK', 'HIGH', 'SENT', 'VIEWED', 'PLANNED'].includes(status)) {
    colorScheme = 'orange';
  } else if (['CRITICAL', 'NOT_READY', 'REJECTED', 'CANCELLED', 'OFFLINE', 'ABORTED', 'DENIED', 'FAILURE'].includes(status)) {
    colorScheme = 'red';
  } else if (['ASSIGNED', 'EN_ROUTE_TO_SCENE', 'ON_SCENE', 'EN_ROUTE_TO_HOSPITAL', 'SELECTED_AS_DESTINATION', 'IN_TRANSIT', 'COORDINATING_DESTINATION'].includes(status)) {
    colorScheme = 'blue';
  }
  return <Badge colorScheme={colorScheme}>{status}</Badge>;
}

export function SimulatedTag({ isSimulated }: { isSimulated?: boolean }) {
  if (!isSimulated) return null;
  return (
    <Badge colorScheme="yellow" variant="solid" fontSize="0.65rem">
      SIMULATED
    </Badge>
  );
}

export function DisclaimerBanner({ text }: { text: string }) {
  return (
    <Box p={3} borderRadius="md" bg="amber.50" borderWidth="1px" borderColor="orange.200" className="bg-amber-50">
      <HStack align="flex-start" spacing={2}>
        <AlertTriangle size={16} color="#b45309" />
        <Text fontSize="xs" color="orange.900">
          {text}
        </Text>
      </HStack>
    </Box>
  );
}
