import { z } from 'zod';
import { AMBULANCE_STATUSES, AMBULANCE_TYPES, CREW_ROLES, GPS_SOURCES } from './ambulances.types';

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 minutes clock-skew tolerance

export const recordGpsLocationBodySchema = z
  .object({
    latitude: z
      .number()
      .finite('Latitude must be a finite number')
      .min(-90, 'Latitude must be between -90 and 90')
      .max(90, 'Latitude must be between -90 and 90'),
    longitude: z
      .number()
      .finite('Longitude must be a finite number')
      .min(-180, 'Longitude must be between -180 and 180')
      .max(180, 'Longitude must be between -180 and 180'),
    accuracyMeters: z.number().finite().min(0).max(50_000).nullable().optional(),
    speedKmh: z.number().finite().min(0).max(300).nullable().optional(),
    headingDegrees: z.number().finite().min(0).lt(360).nullable().optional(),
    source: z.enum(GPS_SOURCES).default('BROWSER_GPS'),
    isSimulated: z.boolean().optional(),
    recordedAt: z.string().datetime({ offset: true, message: 'recordedAt must be a valid ISO-8601 timestamp' }),
  })
  .refine(
    (data) => new Date(data.recordedAt).getTime() <= Date.now() + MAX_FUTURE_SKEW_MS,
    {
      path: ['recordedAt'],
      message: 'recordedAt cannot be more than 5 minutes in the future',
    },
  );

export const locationHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  incidentId: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

export const ambulanceIdParamSchema = z.object({
  id: z.string().uuid('Invalid ambulance ID'),
});

export const crewAssignmentParamsSchema = z.object({
  id: z.string().uuid('Invalid ambulance ID'),
  crewAssignmentId: z.string().uuid('Invalid crew assignment ID'),
});

export const listAmbulancesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(AMBULANCE_STATUSES).optional(),
  ambulanceType: z.enum(AMBULANCE_TYPES).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

export const createAmbulanceBodySchema = z
  .object({
    vehicleNumber: z.string().trim().min(3).max(40),
    callSign: z.string().trim().min(2).max(30),
    ambulanceType: z.enum(AMBULANCE_TYPES),
    homeStationName: z.string().trim().min(2).max(120),
    homeLatitude: z.number().min(-90).max(90).finite().nullable().optional(),
    homeLongitude: z.number().min(-180).max(180).finite().nullable().optional(),
    isSimulated: z.boolean().optional(),
  })
  .refine(
    (data) => {
      const hasLat = data.homeLatitude !== undefined && data.homeLatitude !== null;
      const hasLng = data.homeLongitude !== undefined && data.homeLongitude !== null;
      return hasLat === hasLng;
    },
    { message: 'Both homeLatitude and homeLongitude must be provided together' },
  );

export const updateAmbulanceBodySchema = z
  .object({
    ambulanceType: z.enum(AMBULANCE_TYPES).optional(),
    homeStationName: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['AVAILABLE', 'OUT_OF_SERVICE']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const assignCrewBodySchema = z.object({
  userId: z.string().uuid('Invalid user ID'),
  crewRole: z.enum(CREW_ROLES),
});
