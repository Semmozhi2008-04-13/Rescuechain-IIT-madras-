import { z } from 'zod';
import { ROLE_CODES } from '../users/users.types';

export const loginBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required').max(255),
  password: z.string().min(1, 'Password is required').max(128),
});

export const demoLoginBodySchema = z.object({
  roleCode: z.enum(ROLE_CODES).default('CONTROL_ROOM_OPERATOR'),
});

export const changePasswordBodySchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: z
      .string()
      .min(10, 'New password must be at least 10 characters long')
      .max(128, 'New password must not exceed 128 characters'),
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from current password',
  });
