import { ProtectedShell } from '@/components/ProtectedShell';
import { ControlRoomLiveMapPanel } from '@/features/control-room/ControlRoomLiveMapPanel';

export default function ControlRoomMapPage() {
  return (
    <ProtectedShell
      allowedRoles={['CONTROL_ROOM_OPERATOR', 'ADMIN', 'EMERGENCY_COORDINATOR']}
      title="Live Ambulance Map"
      subtitle="Authenticated real-time OpenStreetMap tracking via Socket.IO."
    >
      <ControlRoomLiveMapPanel />
    </ProtectedShell>
  );
}
