'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { authService } from '@/lib/services/authService';
import type { AuthUser, RoleCode } from '@/lib/services/contracts';
import { disconnectRescueChainSocket } from '@/lib/socketClient';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  demoLogin: (roleCode: RoleCode) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasAnyRole: (roles: readonly RoleCode[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const me = await authService.getMe();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const authenticated = await authService.login(email, password);
    setUser(authenticated);
    return authenticated;
  }, []);

  const demoLogin = useCallback(async (roleCode: RoleCode): Promise<AuthUser> => {
    const authenticated = await authService.demoLogin(roleCode);
    setUser(authenticated);
    return authenticated;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } catch {
      // Clear local session state cleanly even if the network/rate-limiter rejects logout.
    } finally {
      disconnectRescueChainSocket();
      setUser(null);
    }
  }, []);

  const hasAnyRole = useCallback(
    (roles: readonly RoleCode[]) =>
      user !== null && user.roles.some((role) => roles.includes(role)),
    [user],
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, demoLogin, logout, refreshUser, hasAnyRole }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
