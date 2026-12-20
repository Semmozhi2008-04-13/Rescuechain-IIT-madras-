import { ProtectedShell } from '@/components/ProtectedShell';
import { ControlRoomDashboard } from '@/features/control-room/ControlRoomDashboard';

export default function ControlRoomPage() {
  return (
    <ProtectedShell
      allowedRoles={['CONTROL_ROOM_OPERATOR', 'ADMIN']}
      title="Control Room Dashboard"
      subtitle="Incident intake, ambulance availability, assignment dispatch, and live OpenStreetMap tracking."
    >
      <ControlRoomDashboard />
    </ProtectedShell>
  );
}
