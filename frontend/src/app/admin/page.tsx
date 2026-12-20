import { ProtectedShell } from '@/components/ProtectedShell';
import { AdminDashboard } from '@/features/admin/AdminDashboard';

export default function AdminPage() {
  return (
    <ProtectedShell
      allowedRoles={['ADMIN']}
      title="Administration Console"
      subtitle="Admin-controlled user registration, role management, hospital/ambulance directories, and append-only audit logs."
    >
      <AdminDashboard />
    </ProtectedShell>
  );
}
