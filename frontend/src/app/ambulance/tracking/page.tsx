import { Text } from '@chakra-ui/react';
import { ProtectedShell } from '@/components/ProtectedShell';
import { AmbulanceGpsTracker } from '@/features/gps/AmbulanceGpsTracker';

interface AmbulanceTrackingPageProps {
  searchParams: Promise<{ ambulanceId?: string; callSign?: string }>;
}

export default async function AmbulanceTrackingPage({
  searchParams,
}: AmbulanceTrackingPageProps) {
  const params = await searchParams;
  const ambulanceId = params.ambulanceId;
  const callSign = params.callSign ?? 'Assigned Ambulance';

  return (
    <ProtectedShell
      allowedRoles={['MEDICAL_STAFF', 'AMBULANCE_DRIVER']}
      title="Live GPS Tracking"
      subtitle="Transmit device Browser Geolocation coordinates to the RescueChain API."
    >
      {!ambulanceId ? (
        <Text color="gray.700">
          Provide an assigned <code>ambulanceId</code> query parameter to start Browser GPS tracking.
        </Text>
      ) : (
        <AmbulanceGpsTracker ambulanceId={ambulanceId} callSign={callSign} />
      )}
    </ProtectedShell>
  );
}
