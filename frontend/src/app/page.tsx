'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/components/AuthContext';
import { LoadingState } from '@/components/StateViews';
import { getHomeRouteForRoles } from '@/lib/services/contracts';

export default function HomePage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
      return;
    }
    router.replace(getHomeRouteForRoles(user.roles));
  }, [loading, user, router]);

  return <LoadingState message="Opening RescueChain..." />;
}
