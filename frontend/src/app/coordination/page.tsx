import { ProtectedShell } from '@/components/ProtectedShell';
import { CoordinationDashboard } from '@/features/coordination/CoordinationDashboard';

export default function CoordinationPage() {
  return (
    <ProtectedShell
      allowedRoles={['EMERGENCY_COORDINATOR', 'CONTROL_ROOM_OPERATOR', 'ADMIN']}
      title="Coordination Dashboard"
      subtitle="Nearby hospital discovery, clinical capability matching, non-traffic-aware OSRM ETAs, phone readiness verification, referrals, and human destination decisions."
    >
      <CoordinationDashboard />
    </ProtectedShell>
  );
}
