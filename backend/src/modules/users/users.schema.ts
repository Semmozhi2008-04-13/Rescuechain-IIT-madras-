import { z } from 'zod';
import { ROLE_CODES } from './users.types';

export const roleCodeSchema = z.enum(ROLE_CODES);

export const userIdParamSchema = z.object({
  id: z.string().uuid('Invalid user ID'),
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: roleCodeSchema.optional(),
  hospitalId: z.string().uuid().optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const createUserBodySchema = z.object({
  email: z.string().trim().toLowerCase().email('Valid email is required').max(255),
  fullName: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(5).max(30).nullable().optional(),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters long')
    .max(128, 'Password must not exceed 128 characters'),
  roleCodes: z.array(roleCodeSchema).min(1, 'At least one role is required'),
  hospitalId: z.string().uuid().nullable().optional(),
  mustChangePassword: z.boolean().optional(),
});

export const updateUserBodySchema = z
  .object({
    fullName: z.string().trim().min(2).max(150).optional(),
    phone: z.string().trim().min(5).max(30).nullable().optional(),
    hospitalId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const replaceUserRolesBodySchema = z.object({
  roleCodes: z.array(roleCodeSchema).min(1, 'At least one role is required'),
});
