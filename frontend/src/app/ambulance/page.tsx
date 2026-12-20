import { ProtectedShell } from '@/components/ProtectedShell';
import { AmbulanceDashboard } from '@/features/ambulance/AmbulanceDashboard';

export default function AmbulancePage() {
  return (
    <ProtectedShell
      allowedRoles={['MEDICAL_STAFF', 'AMBULANCE_DRIVER']}
      title="Ambulance Crew Interface"
      subtitle="Assigned incident, live Browser GPS tracking, and authorised clinical requirement submission."
    >
      <AmbulanceDashboard />
    </ProtectedShell>
  );
}
