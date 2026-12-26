import { apiClient, type ApiEnvelope } from '../apiClient';
import type { AuthUser, RoleCode } from './contracts';

export const authService = {
  async login(email: string, password: string): Promise<AuthUser> {
    const res = await apiClient.post<ApiEnvelope<{ user: AuthUser }>>('/auth/login', {
      email,
      password,
    });
    return res.data.data.user;
  },

  async demoLogin(roleCode: RoleCode): Promise<AuthUser> {
    const res = await apiClient.post<ApiEnvelope<{ user: AuthUser }>>('/auth/demo-login', {
      roleCode,
    });
    return res.data.data.user;
  },

  async logout(): Promise<void> {
    await apiClient.post('/auth/logout');
  },

  async refresh(): Promise<AuthUser> {
    const res = await apiClient.post<ApiEnvelope<{ user: AuthUser }>>('/auth/refresh');
    return res.data.data.user;
  },

  async getMe(): Promise<AuthUser> {
    const res = await apiClient.get<ApiEnvelope<{ user: AuthUser }>>('/auth/me');
    return res.data.data.user;
  },
};
