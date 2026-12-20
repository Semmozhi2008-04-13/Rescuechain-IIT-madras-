export const ROLE_CODES = [
  'ADMIN',
  'CONTROL_ROOM_OPERATOR',
  'AMBULANCE_DRIVER',
  'MEDICAL_STAFF',
  'HOSPITAL_REPRESENTATIVE',
  'EMERGENCY_COORDINATOR',
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const PERMISSIONS = [
  'users:manage',
  'roles:manage',
  'config:manage',
  'audit:read',
  'hospitals:manage_all',
  'hospitals:manage_own',
  'hospitals:discover',
  'ambulances:manage',
  'ambulances:gps_submit',
  'incidents:create',
  'incidents:read_all',
  'incidents:read_assigned',
  'incidents:assign_ambulance',
  'clinical_requirements:author',
  'clinical_requirements:read',
  'verifications:record',
  'recommendations:run',
  'referrals:manage',
  'referrals:respond_own_hospital',
  'destination:select',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<RoleCode, readonly Permission[]> = {
  ADMIN: [
    'users:manage',
    'roles:manage',
    'config:manage',
    'audit:read',
    'hospitals:manage_all',
    'hospitals:discover',
    'ambulances:manage',
    'incidents:read_all',
  ],
  CONTROL_ROOM_OPERATOR: [
    'hospitals:discover',
    'ambulances:manage',
    'incidents:create',
    'incidents:read_all',
    'incidents:assign_ambulance',
    'clinical_requirements:read',
    'recommendations:run',
    'destination:select',
  ],
  EMERGENCY_COORDINATOR: [
    'hospitals:discover',
    'incidents:read_all',
    'clinical_requirements:read',
    'verifications:record',
    'recommendations:run',
    'referrals:manage',
    'destination:select',
  ],
  MEDICAL_STAFF: [
    'ambulances:gps_submit',
    'incidents:read_assigned',
    'clinical_requirements:author',
    'clinical_requirements:read',
  ],
  AMBULANCE_DRIVER: [
    'ambulances:gps_submit',
    'incidents:read_assigned',
  ],
  HOSPITAL_REPRESENTATIVE: [
    'hospitals:manage_own',
    'clinical_requirements:read',
    'referrals:respond_own_hospital',
  ],
};

export interface RoleRecord {
  id: string;
  code: RoleCode;
  name: string;
  description: string;
  isSystemRole: boolean;
  canAuthorClinicalRequirements: boolean;
}

export interface UserWithAuthRecord {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  phone: string | null;
  hospitalId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  roles: RoleCode[];
  canAuthorClinicalRequirements: boolean;
  activeAmbulanceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PublicUser = Omit<UserWithAuthRecord, 'passwordHash'>;

export interface CreateUserInput {
  email: string;
  fullName: string;
  phone?: string | null;
  password: string;
  roleCodes: RoleCode[];
  hospitalId?: string | null;
  mustChangePassword?: boolean;
}

export interface UpdateUserInput {
  fullName?: string;
  phone?: string | null;
  hospitalId?: string | null;
  isActive?: boolean;
}

export interface ListUsersQuery {
  page: number;
  limit: number;
  role?: RoleCode;
  hospitalId?: string;
  isActive?: boolean;
  search?: string;
}

export function getPermissionsForRoles(roles: readonly RoleCode[]): Permission[] {
  const granted = new Set<Permission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role] ?? []) {
      granted.add(permission);
    }
  }
  return [...granted];
}
