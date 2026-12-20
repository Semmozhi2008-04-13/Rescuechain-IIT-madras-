import { ProtectedShell } from '@/components/ProtectedShell';
import { HospitalDashboard } from '@/features/hospital/HospitalDashboard';

export default function HospitalPage() {
  return (
    <ProtectedShell
      allowedRoles={['HOSPITAL_REPRESENTATIVE']}
      title="Hospital Dashboard"
      subtitle="Directory profile, declared capabilities/equipment/specialists, and incoming referral responses."
    >
      <HospitalDashboard />
    </ProtectedShell>
  );
}
