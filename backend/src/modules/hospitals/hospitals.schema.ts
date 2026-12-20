import { z } from 'zod';
import {
  CAPABILITY_LEVELS,
  CONTACT_TYPES,
  FACILITY_TYPES,
  ON_CALL_POLICIES,
  SERVICE_SCHEDULES,
  TRAUMA_LEVELS,
} from './hospitals.types';

function parseCapabilityCodeList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter((item) => item.length > 0);
}

export const hospitalIdParamSchema = z.object({
  id: z.string().uuid('Invalid hospital ID'),
});

export const hospitalContactParamsSchema = z.object({
  id: z.string().uuid('Invalid hospital ID'),
  contactId: z.string().uuid('Invalid contact ID'),
});

export const listHospitalsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  city: z.string().trim().min(1).max(100).optional(),
  traumaLevel: z.enum(TRAUMA_LEVELS).optional(),
  capabilityCode: z.string().trim().min(1).max(60).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const nearbyHospitalsQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90, 'Latitude must be between -90 and 90').max(90),
  lng: z.coerce.number().finite().min(-180, 'Longitude must be between -180 and 180').max(180),
  radiusMeters: z.coerce.number().int().min(500).max(200_000).default(25_000),
  capabilityCodes: z.string().optional().transform(parseCapabilityCodeList),
  preferredCodes: z.string().optional().transform(parseCapabilityCodeList),
});

export const createHospitalBodySchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(200),
  facilityType: z.enum(FACILITY_TYPES),
  addressLine: z.string().trim().min(3).max(255),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  postalCode: z.string().trim().max(20).nullable().optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  emergencyPhone: z.string().trim().min(5).max(40),
  switchboardPhone: z.string().trim().max(40).nullable().optional(),
  traumaLevel: z.enum(TRAUMA_LEVELS).default('NONE'),
  is24x7: z.boolean().default(true),
  isSimulated: z.boolean().default(false),
});

export const updateHospitalBodySchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    facilityType: z.enum(FACILITY_TYPES).optional(),
    addressLine: z.string().trim().min(3).max(255).optional(),
    city: z.string().trim().min(2).max(100).optional(),
    state: z.string().trim().min(2).max(100).optional(),
    postalCode: z.string().trim().max(20).nullable().optional(),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    emergencyPhone: z.string().trim().min(5).max(40).optional(),
    switchboardPhone: z.string().trim().max(40).nullable().optional(),
    traumaLevel: z.enum(TRAUMA_LEVELS).optional(),
    is24x7: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  })
  .refine(
    (data) => (data.latitude !== undefined) === (data.longitude !== undefined),
    { message: 'Both latitude and longitude must be provided together when updating location' },
  );

export const upsertHospitalCapabilitiesBodySchema = z.object({
  items: z
    .array(
      z.object({
        capabilityId: z.string().uuid(),
        capabilityLevel: z.enum(CAPABILITY_LEVELS).default('PRIMARY'),
        serviceSchedule: z.enum(SERVICE_SCHEDULES).default('24X7'),
        notes: z.string().trim().max(400).nullable().optional(),
        isListedActive: z.boolean().default(true),
      }),
    )
    .min(1),
});

export const upsertHospitalEquipmentBodySchema = z.object({
  items: z
    .array(
      z.object({
        equipmentCode: z.string().trim().min(2).max(60),
        equipmentName: z.string().trim().min(2).max(150),
        category: z.string().trim().min(2).max(80),
        declaredCount: z.number().int().min(0).max(10_000),
        notes: z.string().trim().max(400).nullable().optional(),
        isListedActive: z.boolean().default(true),
      }),
    )
    .min(1),
});

export const upsertHospitalSpecialistsBodySchema = z.object({
  items: z
    .array(
      z.object({
        specialtyCode: z.string().trim().min(2).max(60),
        specialtyName: z.string().trim().min(2).max(150),
        declaredCount: z.number().int().min(0).max(1_000),
        onCallPolicy: z.enum(ON_CALL_POLICIES),
        notes: z.string().trim().max(400).nullable().optional(),
        isListedActive: z.boolean().default(true),
      }),
    )
    .min(1),
});

export const createHospitalContactBodySchema = z.object({
  contactType: z.enum(CONTACT_TYPES),
  name: z.string().trim().min(2).max(150),
  phone: z.string().trim().min(5).max(40),
  extension: z.string().trim().max(20).nullable().optional(),
  availableHours: z.string().trim().min(2).max(60).default('24x7'),
  isPrimary: z.boolean().default(false),
});

export const updateHospitalContactBodySchema = z
  .object({
    contactType: z.enum(CONTACT_TYPES).optional(),
    name: z.string().trim().min(2).max(150).optional(),
    phone: z.string().trim().min(5).max(40).optional(),
    extension: z.string().trim().max(20).nullable().optional(),
    availableHours: z.string().trim().min(2).max(60).optional(),
    isPrimary: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided',
  });

export const createCapabilityBodySchema = z.object({
  categoryId: z.string().uuid(),
  code: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(400).default(''),
});
