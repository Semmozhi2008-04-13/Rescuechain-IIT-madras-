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
    <Center py={12} role="status" aria-live="polite">
      <Stack align="center" spacing={3}>
        <Spinner size="md" color="blue.500" thickness="3px" />
        <Text fontSize="sm" color="gray.600" fontWeight="medium">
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
    <Box
      p={4}
      borderRadius="lg"
      bg="red.50"
      borderWidth="1px"
      borderColor="red.200"
      role="alert"
    >
      <HStack align="flex-start" justify="space-between" wrap="wrap" gap={3}>
        <HStack align="flex-start" spacing={3}>
          <Box mt={0.5} flexShrink={0}>
            <AlertCircle color="#c53030" size={18} />
          </Box>
          <Box>
            <Heading size="xs" color="red.800">
              Action could not be completed
            </Heading>
            <Text fontSize="sm" color="red.700" mt={0.5}>
              {message}
            </Text>
          </Box>
        </HStack>
        {onRetry && (
          <Button
            size="sm"
            colorScheme="red"
            variant="outline"
            leftIcon={<RefreshCw size={14} />}
            onClick={onRetry}
          >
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
      p={6}
      borderRadius="lg"
      borderWidth="1px"
      borderStyle="dashed"
      borderColor="gray.300"
      bg="white"
      textAlign="center"
    >
      <Stack align="center" spacing={2}>
        <Inbox size={24} color="#64748b" />
        <Heading size="xs" color="gray.800">
          {title}
        </Heading>
        <Text fontSize="xs" color="gray.500" maxW="xs">
          {description}
        </Text>
      </Stack>
    </Box>
  );
}

const STATUS_DOT_COLOR: Record<string, string> = {
  green: '#16a34a',
  orange: '#ea580c',
  red: '#dc2626',
  blue: '#2563eb',
  gray: '#64748b',
};

function formatStatusLabel(status: string): string {
  return status
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function StatusBadge({ status }: { status: string }) {
  let colorScheme = 'gray';
  if (
    [
      'CONFIRMED_READY',
      'ACCEPTED',
      'AVAILABLE',
      'COMPLETED',
      'HANDOVER_COMPLETED',
      'HANDOVER_COMPLETE',
      'FRESH',
      'SUCCESS',
      'CLOSED',
    ].includes(status)
  ) {
    colorScheme = 'green';
  } else if (
    [
      'CONDITIONALLY_READY',
      'CONDITIONALLY_ACCEPTED',
      'STALE',
      'PENDING_CALLBACK',
      'HIGH',
      'MODERATE',
      'SENT',
      'VIEWED',
      'PLANNED',
      'REPORTED',
    ].includes(status)
  ) {
    colorScheme = 'orange';
  } else if (
    [
      'CRITICAL',
      'NOT_READY',
      'REJECTED',
      'CANCELLED',
      'OFFLINE',
      'ABORTED',
      'DENIED',
      'FAILURE',
    ].includes(status)
  ) {
    colorScheme = 'red';
  } else if (
    [
      'ASSIGNED',
      'AMBULANCE_ASSIGNED',
      'EN_ROUTE_TO_SCENE',
      'ON_SCENE',
      'TRANSPORTING',
      'EN_ROUTE_TO_HOSPITAL',
      'AT_HOSPITAL',
      'ARRIVED_AT_HOSPITAL',
      'SELECTED_AS_DESTINATION',
      'DESTINATION_SELECTED',
      'IN_TRANSIT',
      'COORDINATING_DESTINATION',
      'LOW',
    ].includes(status)
  ) {
    colorScheme = 'blue';
  }

  return (
    <Badge
      colorScheme={colorScheme}
      fontSize="0.62rem"
      display="inline-flex"
      alignItems="center"
      gap={1.5}
      role="status"
    >
      <Box
        w="6px"
        h="6px"
        borderRadius="full"
        bg={STATUS_DOT_COLOR[colorScheme]}
        aria-hidden="true"
        flexShrink={0}
      />
      {formatStatusLabel(status)}
    </Badge>
  );
}

export function SimulatedTag({ isSimulated }: { isSimulated?: boolean }) {
  if (!isSimulated) return null;
  return (
    <Badge colorScheme="yellow" variant="solid" fontSize="0.6rem">
      SIM
    </Badge>
  );
}

export function DisclaimerBanner({ text }: { text: string }) {
  return (
    <Box p={3} borderRadius="lg" bg="orange.50" borderWidth="1px" borderColor="orange.200">
      <HStack align="flex-start" spacing={2}>
        <Box mt={0.5} flexShrink={0}>
          <AlertTriangle size={15} color="#b45309" />
        </Box>
        <Text fontSize="xs" color="orange.900" lineHeight={1.5}>
          {text}
        </Text>
      </HStack>
    </Box>
  );
}
